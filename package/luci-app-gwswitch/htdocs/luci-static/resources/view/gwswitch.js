'use strict';
'require view';
'require form';
'require fs';
'require poll';
'require uci';
'require ui';

var GW_INIT = '/etc/init.d/gwswitch';
var GW_TOPO = '/usr/bin/meshctl-topology';

function parseKV(res) {
	var st = {};

	if (res && res.stdout)
		res.stdout.trim().split('\n').forEach(function(line) {
			var i = line.indexOf('=');

			if (i > 0)
				st[line.substring(0, i)] = line.substring(i + 1);
		});

	return st;
}

function macLower(mac) {
	return (mac || '').toLowerCase();
}

/* 与 init.d 校验一致:6 段冒号,每段 2 位 hex 或 *(OUI 通配) */
function macValid(mac) {
	return /^(?:[0-9a-fA-F*]{2}:){5}[0-9a-fA-F*]{2}$/.test(mac || '');
}

/* Map 实例级保存钩子:收集 UI 值入暂存(commit)后直接落盘并跑 init.d apply,
 * 不走 Map 自带的应用对话框(其 promise resolve 时机不可控且失败静默) */
function mapSaveHandler(view, extraPreSave) {
	return function(ev, mode) {
		if (extraPreSave)
			extraPreSave();

		return this.save(null, true).then(function() {
			return ui.changes.apply(false);
		}).then(function() {
			return fs.exec(GW_INIT, ['apply']).catch(function() {});
		}).then(function() {
			return view.refreshDevices();
		}).catch(function(e) {
			ui.addNotification(null, E('p', {}, _('保存/应用失败: %s').format(e.message ? e.message : e)), 'error');
		});
	};
}

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(fs.exec(GW_INIT, ['status']), null),
			L.resolveDefault(fs.exec(GW_TOPO), null),
			uci.load('gwswitch')
		]);
	},

	parseTopology: function(res) {
		var data = null;

		try { data = JSON.parse((res && res.stdout) || ''); }
		catch(e) {}

		if (!data || !data.main)
			return null;

		var devices = [];
		var collect = function(detail, node) {
			(detail || []).forEach(function(d) {
				devices.push({
					name: d.name || d.ip || d.mac || '',
					mac: macLower(d.mac),
					ip: d.ip || '',
					signal: d.signal || '',
					gw: d.gw || '',
					observed: d.observed === '1',
					node: node || ''
				});
			});
		};

		collect(data.main.detail, data.main.name || _('主路由'));
		(data.nodes || []).forEach(function(n) {
			collect(n.detail, n.label || n.ip || '');
		});

		return devices;
	},

	/* UCI device 段快照:{ mac: { sid, note } } */
	snapshotDevices: function() {
		var map = {};

		uci.sections('gwswitch', 'device', function(s) {
			if (s.mac)
				map[macLower(s.mac)] = { sid: s['.name'], note: s.note || '' };
		});

		return map;
	},

	findDeviceSid: function(mac) {
		var found = null;

		uci.sections('gwswitch', 'device', function(s) {
			if (macLower(s.mac) === mac && !found)
				found = s['.name'];
		});

		return found;
	},

	/* 在线勾选差异 -> UCI 段增删 */
	applyCheckboxes: function() {
		var self = this;

		Object.keys(this.pending).forEach(function(mac) {
			var checked = self.pending[mac];
			var sid = self.findDeviceSid(mac);

			if (checked && !sid)
				uci.add('gwswitch', 'device', { mac: mac, note: self.deviceNames[mac] || '' });
			else if (!checked && sid)
				uci.remove('gwswitch', sid);
		});

		this.pending = {};
	},

	handleKick: function(ev) {
		var self = this;

		return fs.exec(GW_INIT, ['kick']).then(L.bind(function(res) {
			var st = parseKV(res);

			if (st.kicked == null) {
				ui.addNotification(null, E('p', {}, _('踢线命令无输出,请确认 /etc/init.d/gwswitch 存在且固件包含 luci-app-gwswitch')), 'warning');
				return;
			}

			if (st.kicked === '-1') {
				ui.addNotification(null, E('p', {}, _('踢线未执行(功能未启用或设备清单为空),请先保存配置')), 'warning');
				return;
			}

			var fwd = parseInt(st.forwarded || '0', 10) || 0;
			if (fwd > 0) {
				ui.addNotification(null, E('p', {}, _('本机踢线 %s 台,另已向设备所在节点转发 %d 台踢线指令(经 Mesh 心跳下发,数秒内自动断开重连)。').format(st.kicked, fwd)), 'info');
			} else {
				ui.addNotification(null, E('p', {}, _('已踢线 %s 台设备,终端将自动重连并获取新网关(数秒内生效)。').format(st.kicked)), 'info');
			}

			/* LuCI poll 模块无 schedule 方法,改用延时刷新(poll 循环本身也在跑) */
			window.setTimeout(L.bind(self.refreshDevices, self), 5000);
		}, this)).catch(L.bind(function(e) {
			ui.addNotification(null, E('p', {}, _('踢线失败: %s').format(e.message || e)), 'error');
		}, this));
	},

	/* 顶部启用开关:点击即保存并应用(uci.save 仅写暂存区,必须追加 changes.apply 才真正落盘) */
	handleToggleEnabled: function(ev) {
		var self = this;
		var v = ev.target.checked ? '1' : '0';

		uci.set('gwswitch', 'config', 'enabled', v);

		return uci.save().then(function() {
			/* 与「保存并应用」同路径:非回滚模式直接 commit 到 /etc/config */
			return ui.changes.apply(false);
		}).then(function() {
			return fs.exec(GW_INIT, ['apply']);
		}).then(function() {
			ui.addNotification(null, E('p', {}, v === '1'
				? _('网关分流已启用:分流配置已编译并应用')
				: _('网关分流已禁用:已清除 dnsmasq 分流配置,全部设备回归默认网关')), 'info');

			return self.refreshDevices();
		}).catch(function(e) {
			ui.addNotification(null, E('p', {}, _('操作失败: %s').format(e.message || e)), 'error');
		});
	},

	fmtState: function(dev, configured, gwIp) {
		if (!dev.mac)
			return _('meshtopo 版本过旧(无 MAC),升级固件后可勾选');
		if (!configured)
			return _('未加入(走主路由)');

		var s = _('已加入(目标网关 %s)').format(gwIp || '-');

		if (dev.observed)
			s += ' · ' + _('实测已见经旁路转发');

		return s;
	},

	buildStatusTable: function(st) {
		var self = this;
		var gwIp = st.gateway || '';
		var enabled = uci.get('gwswitch', 'config', 'enabled') === '1';

		return E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'style': 'width:33%' }, _('功能开关')),
				E('td', { 'class': 'td' }, E('label', {
					'style': 'display:inline-flex;align-items:center;gap:10px;cursor:pointer;user-select:none'
				}, [
					E('input', {
						'type': 'checkbox',
						'checked': enabled,
						'change': ui.createHandlerFn(self, 'handleToggleEnabled'),
						'title': _('点击后立即保存并应用')
					}),
					E('span', { 'style': enabled ? 'font-weight:600' : '' },
						enabled ? _('启用中') : _('已禁用'))
				]))
			]),
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, _('旁路网关 / DNS')),
				E('td', { 'class': 'td' }, gwIp ? (gwIp + (st.dns && st.dns !== gwIp ? ' / ' + st.dns : '')) : '-')
			]),
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, _('清单设备数')),
				E('td', { 'class': 'td' }, st.devices || '0')
			]),
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, _('dnsmasq 编译状态')),
				E('td', { 'class': 'td' }, st.compiled === '1'
					? _('已生效(分流选项已在下发配置中)')
					: (enabled ? _('未生效(保存后自动应用)') : '-'))
			])
		]);
	},

	buildDeviceTable: function(devs) {
		var self = this;
		var configured = self.snapshotDevices();
		var gwIp = (self.status && self.status.gateway) || '';

		var sorted = (devs || []).slice().sort(function(a, b) {
			var ca = (a.mac && configured[a.mac]) ? 0 : 1;
			var cb = (b.mac && configured[b.mac]) ? 0 : 1;

			if (ca !== cb)
				return ca - cb;

			return (a.name || '').localeCompare(b.name || '');
		});

		var rows = sorted.map(function(dev) {
			var checked = !!(dev.mac && configured[dev.mac]);
			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, dev.name || '-'),
				E('td', { 'class': 'td' }, dev.ip || '-'),
				E('td', { 'class': 'td' }, dev.mac || '-'),
				E('td', { 'class': 'td' }, dev.signal || '-'),
				E('td', { 'class': 'td' }, dev.node || '-'),
				E('td', { 'class': 'td' }, dev.gw || '-'),
				E('td', { 'class': 'td' }, self.fmtState(dev, checked, gwIp)),
				E('td', { 'class': 'td' }, dev.mac
					? E('input', {
						'type': 'checkbox',
						'checked': checked,
						'change': function(ev) {
							self.pending[dev.mac] = ev.target.checked;
							self.deviceNames[dev.mac] = dev.name || '';
						}
					})
					: '-')
			]);
		});

		var titles = E('tr', { 'class': 'tr table-titles' }, [
			E('th', { 'class': 'th' }, _('设备名')),
			E('th', { 'class': 'th' }, _('IP 地址')),
			E('th', { 'class': 'th' }, _('MAC 地址')),
			E('th', { 'class': 'th' }, _('信号')),
			E('th', { 'class': 'th' }, _('接入节点')),
			E('th', { 'class': 'th' }, _('当前网关')),
			E('th', { 'class': 'th' }, _('分流状态')),
			E('th', { 'class': 'th' }, _('走旁路'))
		]);

		return E('table', { 'class': 'table' }, [titles].concat(rows));
	},

	updateNode: function(id, node) {
		var el = document.getElementById(id);

		if (el) {
			node.id = id;
			el.parentNode.replaceChild(node, el);
		}
	},

	refreshDevices: function() {
		var self = this;

		return Promise.all([
			fs.exec(GW_INIT, ['status']),
			fs.exec(GW_TOPO)
		]).then(L.bind(function(d) {
			self.status = parseKV(d[0]);
			self.topoDevices = self.parseTopology(d[1]);

			self.updateNode('gwswitch-status',
				E('div', { 'class': 'cbi-map' }, [
					E('h2', {}, _('当前状态')),
					self.buildStatusTable(self.status)
				]));

			self.updateNode('gwswitch-devices', self.buildDeviceTable(self.topoDevices));
		}, self)).catch(function() {});
	},

	/* 页内 tab 切换(本 LuCI 版本菜单 JSON 不支持 tabs action,改为视图内按钮式标签) */
	switchTab: function(target) {
		var tabs = ['gwswitch-tab-overview', 'gwswitch-tab-settings'];

		this.activeTab = target;

		tabs.forEach(function(id) {
			var pane = document.getElementById(id);
			var btn = document.getElementById(id + '-btn');
			var on = (id === target);

			if (pane)
				pane.style.display = on ? '' : 'none';
			if (btn)
				btn.className = on ? 'cbi-button cbi-button-action' : 'cbi-button';
		});
	},

	render: function(data) {
		var self = this;
		var st = parseKV(data[0]);
		var topoDevices = self.parseTopology(data[1]);

		self.status = st;
		self.topoDevices = topoDevices;
		self.pending = {};
		self.deviceNames = {};
		self.activeTab = 'gwswitch-tab-overview';

		var actionNode = E('div', { 'class': 'cbi-page-actions' }, [
			E('button', {
				'class': 'cbi-button cbi-button-action',
				'click': ui.createHandlerFn(self, 'handleKick')
			}, _('强制生效(踢线重连)')),
			' ',
			E('button', {
				'class': 'cbi-button',
				'click': ui.createHandlerFn(self, 'refreshDevices')
			}, _('刷新设备'))
		]);

		var devTable = topoDevices ? self.buildDeviceTable(topoDevices) : null;
		if (devTable)
			devTable.id = 'gwswitch-devices';

		var topoNode = E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, _('在线设备')),
			E('div', { 'class': 'cbi-map-descr' },
				_('来自 meshtopo 拓扑的实时在线终端。勾选"走旁路"并保存后,该设备将经 DHCP 获取旁路网关;' +
					'已在线设备需等待续租、开关一次 WiFi,或点"强制生效"踢线重连。DHCP 网关切换只在主路由(分流设备清单所在机)实际生效。')),
			actionNode,
			devTable
				|| E('div', { 'class': 'cbi-map-descr' },
					_('未检测到 meshtopo 拓扑输出。安装/启用 luci-app-meshtopo 后此处显示在线设备;' +
						'当前仍可在下方清单中手动添加 MAC。'))
		]);

		/* Tab 1:设备分流(状态 + 开关 + 在线设备 + 分流清单) */
		var m1 = new form.Map('gwswitch', null,
			_('勾选设备走旁路网关,或在清单中手动添加;旁路网关地址等固定参数请切到「基本设置」标签页。'));

		var ds = m1.section(form.GridSection, 'device', _('分流设备清单'),
			_('在线设备的勾选保存后汇总到这里;也可手动添加离线设备 MAC(支持 OUI 通配,如 52:54:00:*)。'));
		ds.addremove = true;
		ds.anonymous = true;
		ds.sortable = false;

		var o = ds.option(form.Value, 'mac', _('MAC 地址'));
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (!value)
				return _('必须填写 MAC');
			if (!macValid(value))
				return _('MAC 格式无效(6 段冒号,每段 2 位 hex 或 *)');
			return true;
		};

		o = ds.option(form.Value, 'note', _('备注'),
			_('仅页面展示,可选'));
		o.rmempty = true;

		/* 保存按钮属于 Map 实例:覆盖实例级 handleSaveApply(挂 apply + 刷新) */
		m1.handleSaveApply = mapSaveHandler(self, function() { self.applyCheckboxes(); });

		/* Tab 2:基本设置(配置一次后不常动) */
		var m2 = new form.Map('gwswitch', null,
			_('旁路网关地址等固定参数,设置一次后通常不再改动;日常查看与设备勾选请用「设备分流」标签页。保存并应用后自动重编译 dnsmasq 分流配置。'));

		var s = m2.section(form.NamedSection, 'config', 'gwswitch', _('基本设置'));
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', _('启用网关分流'),
			_('总开关;关闭并保存后自动清除 dnsmasq 分流配置,全部设备回归默认网关。也可在「设备分流」页顶部开关直接切换'));
		o.rmempty = false;

		o = s.option(form.Value, 'gateway', _('旁路网关地址'),
			_('例如 192.168.68.3(旁路由 LAN IP)'));
		o.rmempty = false;
		o.datatype = 'ip4addr';
		o.placeholder = '192.168.68.3';

		o = s.option(form.Value, 'dns', _('旁路 DNS 地址'),
			_('留空则与网关相同;DNS 必须与网关一起切换,否则域名分流只剩嗅探兜底'));
		o.rmempty = true;
		o.datatype = 'ip4addr';
		o.placeholder = _('(与网关相同)');

		m2.handleSaveApply = mapSaveHandler(self, null);

		return Promise.all([m1.render(), m2.render()]).then(function(nodes) {
			var tabDefs = [
				{ id: 'gwswitch-tab-overview', label: _('设备分流') },
				{ id: 'gwswitch-tab-settings', label: _('基本设置') }
			];

			var tabBar = E('div', { 'style': 'display:flex;gap:8px;margin-bottom:1em;padding-top:1em' }, tabDefs.map(function(t) {
				var active = t.id === self.activeTab;
				return E('button', {
					'id': t.id + '-btn',
					'class': active ? 'cbi-button cbi-button-action' : 'cbi-button',
					'click': function(ev) {
						ev.preventDefault();
						self.switchTab(t.id);
					}
				}, t.label);
			}));

			var tabOverview = E('div', { 'id': 'gwswitch-tab-overview' }, [
				E('div', { 'class': 'cbi-map', 'id': 'gwswitch-status' }, [
					E('h2', {}, _('当前状态')),
					self.buildStatusTable(st)
				]),
				topoNode,
				nodes[0]
			]);

			var tabSettings = E('div', {
				'id': 'gwswitch-tab-settings',
				'style': 'display:none'
			}, [ nodes[1] ]);

			poll.add(L.bind(self.refreshDevices, self), 10);

			return E('div', {}, [ tabBar, tabOverview, tabSettings ]);
		});
	}
});
