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

/* 本 LuCI 的 Map 保存按钮由主题渲染且走 form.js 内部流程(无 cb 钩子、不调 handleSaveApply),
 * 因此勾选差异用自绘按钮驱动:parse 收集 UI 值 -> applyCheckboxes 落 UCI 增删 ->
 * uci.save 写暂存 -> changes.apply 落盘 -> init.d apply 重编译 -> 刷新 */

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

	/* 勾选保存:parse 收集 UI 值 -> UCI 增删(勾=入清单+备注设备名/IP,取消=移除) -> 写暂存 ->
	 * 落盘 -> init.d apply -> 自动踢线(勾选即生效,免手动强制生效) -> 刷新状态/设备表/清单 */
	handleSaveCheckboxes: function(ev) {
		var self = this;

		return self._map.parse().then(function() {
			self.applyCheckboxes();

			return uci.save();
		}).then(function() {
			return ui.changes.apply(false);
		}).then(function() {
			return fs.exec(GW_INIT, ['apply']).catch(function() {});
		}).then(function() {
			/* 勾选即生效:apply 后自动踢线,无线终端数秒内拿到新网关;
			 * 有线/离线设备由 kick 内的租约重置覆盖(租约 1h,最迟约 30 分钟) */
			return fs.exec(GW_INIT, ['kick']).catch(function() { return null; });
		}).then(function(res) {
			var st = parseKV(res);
			var msg = st && st.kicked != null && st.kicked !== '-1'
				? _('已保存并应用:踢线 %s 台无线终端(数秒内生效)').format(st.kicked)
				: _('已保存并应用:勾选设备已同步到分流清单(备注为设备名,无设备名用 IP)');

			if (st && st.kicked != null && st.kicked !== '-1') {
				var fwd = parseInt(st.forwarded || '0', 10) || 0;
				var rst = parseInt(st.reset || '0', 10) || 0;

				if (fwd > 0)
					msg += _('，另 %d 台经节点转发').format(fwd);

				if (rst > 0)
					msg += _('；%d 台有线/离线设备已重置租约(最长约 30 分钟内生效)').format(rst);
			}

			ui.addNotification(null, E('p', {}, msg), 'info');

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

	handleKick: function(ev) {
		var self = this;
		var hasPending = Object.keys(this.pending).length > 0;

		/* 勾选有未保存变更时,先自动保存并应用再踢线,避免“勾了但没保存”导致踢线按旧清单执行 */
		var pre = hasPending ? self.handleSaveCheckboxes(ev) : Promise.resolve();

		return pre.then(function() {
			return fs.exec(GW_INIT, ['kick']).then(L.bind(function(res) {
				var st = parseKV(res);

				if (st.kicked == null) {
					ui.addNotification(null, E('p', {}, _('踢线命令无输出,请确认 /etc/init.d/gwswitch 存在且固件包含 luci-app-gwswitch')), 'warning');
					return;
				}

				if (st.kicked === '-1') {
					ui.addNotification(null, E('p', {}, st.reason === 'disabled'
						? _('踢线未执行:网关分流功能未启用,请先启用')
						: _('踢线未执行:设备清单为空,没有需要踢线的设备(全部设备走主路由)')), 'warning');
					return;
				}

				var fwd = parseInt(st.forwarded || '0', 10) || 0;
				var rst = parseInt(st.reset || '0', 10) || 0;
				var extra = fwd > 0
					? _('，另已向设备所在节点转发 %d 台踢线指令(经 Mesh 心跳下发)').format(fwd)
					: '';
				var wireNote = rst > 0
					? _('；另重置了 %d 台有线固定 IP 设备的租约：设备在下次续租/重连时生效，如需立即生效请在设备上执行 ipconfig /renew').format(rst)
					: '';

				ui.addNotification(null, E('p', {}, _('已踢线 %s 台设备，终端将自动重连并获取新网关(数秒内生效)%s%s。').format(st.kicked, extra, wireNote)), 'info');

				/* LuCI poll 模块无 schedule 方法,改用延时刷新(poll 循环本身也在跑) */
				window.setTimeout(L.bind(self.refreshDevices, self), 5000);
			}, this)).catch(L.bind(function(e) {
				ui.addNotification(null, E('p', {}, _('踢线失败: %s').format(e.message || e)), 'error');
			}, this));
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
				? _('网关分流已启用:分流配置已编译并应用')
				: _('网关分流已禁用:已清除 dnsmasq 分流配置,全部设备回归默认网关')), 'info');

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

		var stateTxt = st.compiled === '1'
			? _('已生效')
			: (st.devices === '0'
				? (enabled ? _('清单为空') : '-')
				: (enabled ? _('未生效') : '-'));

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
					E('span', { 'style': labelStyle }, _('dnsmasq')),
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

			return E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, nameTxt),
				E('td', { 'class': 'td' }, dev.ip || '-'),
				E('td', { 'class': 'td' }, dev.mac || '-'),
				E('td', { 'class': 'td' }, dev.gw || '-'),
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
			E('th', { 'class': 'th', 'title': _('勾选设备显示的是目标网关;设备实际使用需重连/续租后生效(无线已自动踢线,有线最长约 30 分钟)') },
				_('目标网关')),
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

		var actionNode = E('div', { 'class': 'cbi-page-actions' }, [
			E('button', {
				'class': 'cbi-button cbi-button-action',
				'click': ui.createHandlerFn(self, 'handleSaveCheckboxes')
			}, _('保存勾选并应用')),
			' ',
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
				_('勾选“走旁路”后点「保存勾选并应用」即分流并自动踢线:无线终端数秒内生效;有线设备在下次续租时生效(租约 1h,最长约 30 分钟);离线设备上线即生效。取消勾选即停止。')),
			actionNode,
			devTable
				|| E('div', { 'class': 'cbi-map-descr' },
					_('未获取到设备数据。设备表来自 DHCP 租约与 ARP 表(/etc/init.d/gwswitch devices);' +
						'当前仍可在下方清单中手动添加 MAC。'))
		]);

		var m1 = new form.Map('gwswitch', null,
			_('勾选设备走旁路网关后,点上方「保存勾选并应用」生效;旁路网关地址等固定参数请切到「基本设置」标签页。'));

		var ds = m1.section(form.GridSection, 'device', _('分流设备清单'),
			_('离线设备手动添加(支持 OUI 通配);在线勾选保存后自动同步到这里,备注自动取设备名。"固定 IP"填写后该设备 DHCP 固定此 IP 并走旁路(建议避开 .100-249 动态池)。'));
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
			_('填写后该设备每次 DHCP 都固定获取此 IP(同时走旁路网关)。建议避开动态池 192.168.68.100-249,如 192.168.68.20;留空则动态获取,仅分流不改 IP。修改后需保存并应用'));
		o.datatype = 'ip4addr';
		o.rmempty = true;

		/* 勾选保存走自绘「保存勾选并应用」按钮(handleSaveCheckboxes),主题保存按钮仍用于清单行手动增删 */
		this._map = m1;

		poll.add(L.bind(self.refreshDevices, self), 10);

		return m1.render().then(function(node) {
			return E('div', {}, [
				statusNode,
				topoNode,
				E('div', { 'id': 'gwswitch-list' }, [ node ])
			]);
		});
	}
});
