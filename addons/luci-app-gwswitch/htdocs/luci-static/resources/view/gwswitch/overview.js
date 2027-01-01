'use strict';
'require view';
'require form';
'require fs';
'require poll';
'require uci';
'require ui';

var GW_INIT = '/etc/init.d/gwswitch';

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

/* 关闭 Map 主题自带保存按钮(其流程不触发 init.d apply),全页统一用自绘「保存并应用」:
 * parse 收集 UI 值 -> applyCheckboxes 落 UCI 增删 -> uci.save 写暂存 ->
 * changes.apply 落盘 -> init.d apply 重编译 -> 刷新 */

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(fs.exec(GW_INIT, ['status']), null),
			L.resolveDefault(this.loadDevices(), null),
			uci.load('gwswitch')
		]);
	},

	/* 设备数据源(独立插件,不依赖 meshtopo):DHCP 租约 + ARP 表,
	 * 由 init.d 的 devices 命令输出(与 meshctl-topology 同构的 JSON) */
	loadDevices: function() {
		return fs.exec(GW_INIT, ['devices']).catch(function() { return null; });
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
					online: d.online || '',
					live: d.live || '',
					src: d.src || '',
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

	/* 在线勾选差异 -> UCI 段增删(勾=入清单+备注设备名/IP,取消=移除停止分流) */
	applyCheckboxes: function() {
		var self = this;

		/* 顺手清理无 MAC 的空段(手动添加未填 MAC 或历史 bug 残留,会让清单出现“无|无”行) */
		uci.sections('gwswitch', 'device', function(s) {
			if (!s.mac)
				uci.remove('gwswitch', s['.name']);
		});

		Object.keys(this.pending).forEach(function(mac) {
			var checked = self.pending[mac];
			var sid = self.findDeviceSid(mac);

			if (checked && !sid) {
				/* 注意:uci.add 第三参是“段名”而非选项值,必须先 add 再逐项 set */
				var nsid = uci.add('gwswitch', 'device');
				uci.set('gwswitch', nsid, 'mac', mac);
				uci.set('gwswitch', nsid, 'note', self.deviceNames[mac] || '');
			}
			else if (!checked && sid)
				uci.remove('gwswitch', sid);
		});

		this.pending = {};
	},

	/* 全页保存:parse 收集 UI 值 -> 勾选差异落 UCI(勾=入清单+备注,取消=移除) -> 写暂存 ->
	 * 落盘 -> init.d apply 重建策略路由 -> 刷新状态/设备表/清单 */
	handleSaveApply: function(ev) {
		var self = this;

		return self._map.parse().then(function() {
			self.applyCheckboxes();

			return uci.save();
		}).then(function() {
			return ui.changes.apply(false);
		}).then(function() {
			return fs.exec(GW_INIT, ['apply']).catch(function() {});
		}).then(function() {
			/* v2 策略路由:apply 即生效,设备新建连接立即走旁路,无需踢线 */
			ui.addNotification(null, E('p', {}, _('已保存并应用:策略路由已更新,勾选设备的新建连接立即走旁路(秒级生效)')), 'info');

			return self.refreshDevices();
		}).then(function() {
			/* 重新拉配置并重建清单区,让自动添加/移除的行立即可见 */
			return uci.load('gwswitch').then(function() {
				return self.refreshList();
			});
		}).catch(function(e) {
			ui.addNotification(null, E('p', {}, _('保存/应用失败: %s').format(e.message ? e.message : e)), 'error');
		});
	},

	/* 重建分流清单区(GridSection):勾选保存后让自动增删的行立即可见 */
	refreshList: function() {
		var self = this;

		return self._map.render().then(function(node) {
			self.updateNode('gwswitch-list', node);
		});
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
				? _('网关分流已启用:策略路由已重建并生效')
				: _('网关分流已禁用:策略路由已卸载,全部设备回归默认路径')), 'info');

			return self.refreshDevices();
		}).catch(function(e) {
			ui.addNotification(null, E('p', {}, _('操作失败: %s').format(e.message || e)), 'error');
		});
	},

	/* 状态信息条:四张指标卡(网关分流开关/旁路网关/设备数/dnsmasq 状态),卡片式分块呈现 */
	buildStatusStrip: function(st) {
		var self = this;
		var gwIp = st.gateway || '';
		var enabled = uci.get('gwswitch', 'config', 'enabled') === '1';
		var devCount = st.devices || '0';

		var stateTxt;
		if (st.nft_ready === '1')
			stateTxt = _('已生效(%s IP)').format(st.members || '0');
		else if (enabled)
			stateTxt = st.devices === '0' ? _('清单为空') : _('未生效');
		else
			stateTxt = '-';

		var cardStyle = 'flex:1;min-width:150px;background:rgba(127,127,127,.09);border-radius:6px;padding:10px 16px;display:flex;flex-direction:column;gap:5px';
		var labelStyle = 'font-size:11px;opacity:.65;white-space:nowrap';
		var valStyle = 'font-weight:600;white-space:nowrap';

		return E('div', { 'class': 'cbi-map', 'id': 'gwswitch-status' }, [
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:12px;padding:10px 0' }, [
				E('label', {
					'style': cardStyle + ';cursor:pointer;user-select:none',
					'title': _('点击开关立即保存并应用')
				}, [
					E('span', { 'style': labelStyle }, _('网关分流')),
					E('span', { 'style': 'display:flex;align-items:center;gap:8px' }, [
						E('input', {
							'type': 'checkbox',
							'checked': enabled ? 'checked' : null,
							'change': ui.createHandlerFn(self, 'handleToggleEnabled')
						}),
						E('span', { 'style': valStyle },
							enabled ? _('已启用') : _('已停用'))
					])
				]),
				E('div', { 'style': cardStyle }, [
					E('span', { 'style': labelStyle }, _('旁路网关 / DNS')),
					E('span', { 'style': valStyle },
						gwIp ? (gwIp + (st.dns && st.dns !== gwIp ? ' / ' + st.dns : '')) : '-')
				]),
			E('div', { 'style': cardStyle }, [
				E('span', { 'style': labelStyle }, _('分流设备')),
				E('span', { 'style': valStyle }, _('%s 台').format(devCount))
			]),
			E('div', { 'style': cardStyle }, [
				E('span', { 'style': labelStyle }, _('策略路由')),
				E('span', { 'style': valStyle }, stateTxt)
			])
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
			/* 勾选状态:用户已改动但未保存的以 pending 为准,避免轮询重建时视觉被重置 */
			var checked = !!(dev.mac && (dev.mac in self.pending
				? self.pending[dev.mac]
				: configured[dev.mac]));

			/* 独立模式(租约)下租约过期才标“离线租约”;ARP 补录设备不标注(避免误导) */
			var nameTxt = dev.name || dev.ip || dev.mac || '-';
			
			if (dev.online === '0' && dev.src === 'lease')
				nameTxt += ' · ' + _('离线租约');

			var liveTxt = '-';
			if (dev.live === '1')
				liveTxt = _('在走旁路');
			else if (checked)
				liveTxt = _('未生效');

			var liveTitle = dev.live === '1'
				? _('该设备当前 IP 实测在分流集合里,新建连接经旁路转发;已建立的连接走完自然结束')
				: (checked ? _('设备当前 IP 尚未进入分流集合(离线/尚未请求 DHCP);获得 IP 后即时生效') : '');

			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, nameTxt),
				E('td', { 'class': 'td' }, dev.ip || '-'),
				E('td', { 'class': 'td' }, dev.mac || '-'),
				E('td', { 'class': 'td', 'title': liveTitle }, liveTxt),
				E('td', { 'class': 'td' }, dev.mac
					? E('input', {
						'type': 'checkbox',
						'checked': checked ? 'checked' : null,
						'change': function(ev) {
							self.pending[dev.mac] = ev.target.checked;
							/* 备注自动取设备名,无设备名用 IP(设备表数据源已兜底,此处双保险) */
							self.deviceNames[dev.mac] = dev.name || dev.ip || '';
						}
					})
					: '-')
			]);
		});

		var titles = E('tr', { 'class': 'tr table-titles', 'data-no-filter': '1' }, [
			E('th', { 'class': 'th' }, _('设备名')),
			E('th', { 'class': 'th' }, _('IP 地址')),
			E('th', { 'class': 'th' }, _('MAC 地址')),
			E('th', { 'class': 'th', 'title': _('运行态实测:该设备当前 IP 是否真的在分流集合里(nft set),所见即所得') },
				_('旁路状态')),
			E('th', { 'class': 'th' }, _('走旁路'))
		]);

		return E('table', { 'class': 'table' }, [titles].concat(rows));
	},

	/* 设备表文本过滤(按名称/IP/MAC 子串) */
	filterDevices: function(q) {
		q = (q || '').toLowerCase();
		var rows = document.querySelectorAll('#gwswitch-devices tr');

		for (var i = 0; i < rows.length; i++) {
			var tr = rows[i];

			if (tr.hasAttribute('data-no-filter'))
				continue;

			tr.style.display = (!q || tr.textContent.toLowerCase().indexOf(q) >= 0) ? '' : 'none';
		}
	},

	/* 表重建后重新应用过滤词 */
	applyDeviceFilter: function() {
		var el = document.getElementById('gwswitch-filter');
		this.filterDevices(el ? el.value : '');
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
			this.loadDevices()
		]).then(L.bind(function(d) {
			self.status = parseKV(d[0]);
			self.topoDevices = self.parseTopology(d[1]);

			self.updateNode('gwswitch-status', self.buildStatusStrip(self.status));
			self.updateNode('gwswitch-devices', self.buildDeviceTable(self.topoDevices));
			self.applyDeviceFilter();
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

		var statusNode = self.buildStatusStrip(st);

		var actionNode = E('div', { 'class': 'cbi-page-actions', 'style': 'display:flex;gap:8px;align-items:center' }, [
			E('button', {
				'class': 'cbi-button cbi-button-action',
				'title': _('保存在线设备勾选与下方分流清单的全部改动,并重建策略路由'),
				'click': ui.createHandlerFn(self, 'handleSaveApply')
			}, _('保存并应用')),
			E('button', {
				'class': 'cbi-button',
				'click': ui.createHandlerFn(self, 'refreshDevices')
			}, _('刷新设备'))
		]);

		var devTable = topoDevices ? self.buildDeviceTable(topoDevices) : null;
		if (devTable)
			devTable.id = 'gwswitch-devices';

		var topoNode = E('div', { 'class': 'cbi-map' }, [
			E('div', { 'style': 'display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:2px' }, [
				E('div', { 'style': 'font-size:15px;font-weight:600' }, _('在线设备')),
				E('div', { 'style': 'flex:1' }),
				E('input', {
					'type': 'text',
					'class': 'cbi-input-text',
					'id': 'gwswitch-filter',
					'placeholder': _('按名称 / IP / MAC 过滤'),
					'style': 'min-width:200px;max-width:300px',
					'oninput': function(ev) {
						self.filterDevices(ev.target.value);
					}
				})
			]),
			E('div', { 'class': 'cbi-map-descr', 'style': 'opacity:.75;margin-bottom:2px' },
				_('勾选「走旁路」后点上方「保存并应用」即秒级生效;「旁路状态」为运行态实测。')),
			devTable
				|| E('div', { 'class': 'cbi-map-descr' },
					_('未获取到设备数据。设备表来自 DHCP 租约与 ARP 表(/etc/init.d/gwswitch devices);' +
						'当前仍可在下方清单中手动添加 MAC。'))
		]);

		var m1 = new form.Map('gwswitch', null,
			_('主路由按源 IP 策略改道,网关仍为主路由;旁路网关等固定参数在「基本设置」标签页。'));

		/* 关闭 Map 主题自带保存按钮,避免与上方「保存并应用」重复且漏掉 init.d apply */
		m1.handleSaveApply = null;
		m1.handleSave = null;
		m1.handleReset = null;

		var ds = m1.section(form.GridSection, 'device', _('分流设备清单'),
			_('离线设备手动添加(支持 OUI 通配);在线勾选保存后自动同步到这里,备注自动取设备名。"固定 IP"填写后该设备 DHCP 固定此 IP 并参与分流(建议避开 .100-249 动态池)。'));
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

		o = ds.option(form.Value, 'ip', _('固定 IP(可选)'),
			_('填写后该设备每次 DHCP 都固定获取此 IP(同时参与分流)。建议避开动态池 192.168.68.100-249,如 192.168.68.20;留空则动态获取,仅分流不改 IP。修改后需保存并应用'));
		o.datatype = 'ip4addr';
		o.rmempty = true;

		this._map = m1;

		poll.add(L.bind(self.refreshDevices, self), 10);

		return m1.render().then(function(node) {
			return E('div', {}, [
				statusNode,
				actionNode,
				topoNode,
				E('div', { 'id': 'gwswitch-list' }, [ node ])
			]);
		});
	}
});
