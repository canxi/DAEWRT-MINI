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

return view.extend({
	/* 保存前:把在线设备勾选差异落成 UCI device 段增删,再走标准保存/应用 */
	handleSaveApply: function(ev, mode) {
		var self = this;

		self.applyCheckboxes();

		return this.super('handleSaveApply', [ev, mode]).then(function() {
			return fs.exec(GW_INIT, ['apply']).catch(function() {});
		}).then(function() {
			return self.refreshDevices();
		});
	},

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
		return fs.exec(GW_INIT, ['kick']).then(L.bind(function(res) {
			var st = parseKV(res);
			var n = st.kicked || '0';

			if (n === '-1')
				ui.addNotification(null, E('p', {}, _('踢线未执行(功能未启用或设备清单为空),请先保存配置')), 'warning');
			else {
				ui.addNotification(null, E('p', {}, _('已踢线 %s 台设备,终端将自动重连并获取新网关(数秒内生效)。').format(n)), 'info');
				poll.schedule(5);
			}
		}, this)).catch(L.bind(function(e) {
			ui.addNotification(null, E('p', {}, _('踢线失败: %s').format(e.message || e)), 'error');
		}, this));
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
		var gwIp = st.gateway || '';

		return E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'style': 'width:33%' }, _('功能开关')),
				E('td', { 'class': 'td' }, st.enabled === '1' ? _('已启用') : _('已禁用'))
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
					: (st.enabled === '1' ? _('未生效(保存后自动应用)') : '-'))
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

		return E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('设备名')),
				E('th', { 'class': 'th' }, _('IP 地址')),
				E('th', { 'class': 'th' }, _('MAC 地址')),
				E('th', { 'class': 'th' }, _('信号')),
				E('th', { 'class': 'th' }, _('接入节点')),
				E('th', { 'class': 'th' }, _('当前网关')),
				E('th', { 'class': 'th' }, _('分流状态')),
				E('th', { 'class': 'th' }, _('走旁路'))
			]),
			rows
		]);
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

	render: function(data) {
		var self = this;
		var st = parseKV(data[0]);
		var topoDevices = self.parseTopology(data[1]);

		self.status = st;
		self.topoDevices = topoDevices;
		self.pending = {};
		self.deviceNames = {};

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

		var m = new form.Map('gwswitch', _('网关分流'),
			_('按设备 MAC 把 DHCP 下发的网关/DNS 指向旁路网关。命中清单的设备在 DHCP 分配/续租时获得旁路网关与 DNS,' +
				'其余设备继续走主路由。注意:DNS 必须与网关一起切换,否则域名分流只剩嗅探兜底。'));

		var s = m.section(form.NamedSection, 'config', 'gwswitch', _('基本设置'));
		s.addremove = false;

		var o;

		o = s.option(form.Flag, 'enabled', _('启用网关分流'),
			_('总开关;关闭并保存后自动清除 dnsmasq 分流配置,全部设备回归默认网关'));
		o.rmempty = false;

		o = s.option(form.Value, 'gateway', _('旁路网关地址'),
			_('例如 192.168.68.3(旁路由 LAN IP)'));
		o.rmempty = false;
		o.datatype = 'ip4addr';
		o.placeholder = '192.168.68.3';

		o = s.option(form.Value, 'dns', _('旁路 DNS 地址'),
			_('留空则与网关相同;DNS 必须与网关一起切换'));
		o.rmempty = true;
		o.datatype = 'ip4addr';
		o.placeholder = _('(与网关相同)');

		var ds = m.section(form.GridSection, 'device', _('分流设备清单'),
			_('在线设备的勾选保存后汇总到这里;也可手动添加离线设备 MAC(支持 OUI 通配,如 52:54:00:*)。'));
		ds.addremove = true;
		ds.anonymous = true;
		ds.sortable = false;

		o = ds.option(form.Value, 'mac', _('MAC 地址'));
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

		return m.render().then(function(node) {
			poll.add(L.bind(self.refreshDevices, self), 10);

			return E('div', {}, [
				E('div', { 'class': 'cbi-map', 'id': 'gwswitch-status' }, [
					E('h2', {}, _('当前状态')),
					self.buildStatusTable(st)
				]),
				topoNode,
				node
			]);
		});
	}
});
