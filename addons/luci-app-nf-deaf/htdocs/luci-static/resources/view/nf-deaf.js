'use strict';
'require view';
'require form';
'require fs';
'require poll';

return view.extend({
	/* 保存并应用后立即重启服务（procd 的 uci 触发器亦会自动重载，此处为双保险） */
	handleSaveApply: function(ev, mode) {
		return this.super('handleSaveApply', [ev, mode]).then(function() {
			return fs.exec('/etc/init.d/nf_deaf', ['restart']).catch(function() {});
		});
	},

	load: function() {
		return L.resolveDefault(fs.exec('/etc/init.d/nf_deaf', ['status']), null);
	},

	parseStatus: function(res) {
		var st = { module: '', target: '', domain: '', running: '0', packets: '0' };

		if (res && res.stdout) {
			res.stdout.trim().split('\n').forEach(function(line) {
				var i = line.indexOf('=');

				if (i > 0 && st.hasOwnProperty(line.substring(0, i)))
					st[line.substring(0, i)] = line.substring(i + 1);
			});
		}

		return st;
	},

	fmtRunning: function(st) {
		if (st.running === '1')
			return _('已启用（伪造规则已生效）');
		if (st.module === 'loaded')
			return _('已关闭');
		return _('未运行');
	},

	fmtModule: function(st) {
		if (st.module === 'loaded')
			return _('已加载');
		return _('未加载（固件需包含 kmod-nf-deaf）');
	},

	buildStatusNode: function(st) {
		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, _('当前状态')),
			E('div', { 'class': 'cbi-map-descr' },
				_('内核中 nf_deaf 的实时状态，每 5 秒自动刷新')),
			E('table', { 'class': 'table' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th', 'style': 'width:33%' }, _('项目')),
					E('th', { 'class': 'th' }, _('状态'))
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, _('运行状态')),
					E('td', { 'class': 'td', 'id': 'nf-deaf-running' }, this.fmtRunning(st))
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, _('内核模块')),
					E('td', { 'class': 'td', 'id': 'nf-deaf-module' }, this.fmtModule(st))
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, _('伪造域名')),
					E('td', { 'class': 'td', 'id': 'nf-deaf-domain' }, st.domain || '-')
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, _('伪造目标')),
					E('td', { 'class': 'td', 'id': 'nf-deaf-target' }, st.target || '-')
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, _('已触发伪造的报文数')),
					E('td', { 'class': 'td', 'id': 'nf-deaf-packets' }, st.packets || '0')
				])
			])
		]);
	},

	refreshStatus: function() {
		return fs.exec('/etc/init.d/nf_deaf', ['status']).then(L.bind(function(res) {
			var st = this.parseStatus(res);

			var set = function(id, txt) {
				var el = document.getElementById(id);
				if (el) el.textContent = txt;
			};

			set('nf-deaf-running', this.fmtRunning(st));
			set('nf-deaf-module', this.fmtModule(st));
			set('nf-deaf-domain', st.domain || '-');
			set('nf-deaf-target', st.target || '-');
			set('nf-deaf-packets', st.packets || '0');
		}, this)).catch(function() {});
	},

	render: function(statusRes) {
		var self = this;

		var st = this.parseStatus(statusRes);
		var statusNode = this.buildStatusNode(st);

		poll.add(L.bind(this.refreshStatus, this), 5);

		var m = new form.Map('nf_deaf', _('NF Deaf 流量伪装'),
			_('基于内核模块 nf_deaf：当访问指定目标（例如 135.224.117.8）时，' +
				'向该方向注入伪造的 HTTP 请求报文（Host 域名可自定义），其余流量不受影响。' +
				'需要固件包含 kmod-nf-deaf，且内核启用 debugfs 才能自定义伪造域名。'));

		var s = m.section(form.NamedSection, 'config', 'nf_deaf', _('基本设置'));
		s.addremove = false;

		var o;

		o = s.option(form.Flag, 'enabled', _('开启伪造'),
			_('总开关；关闭后移除全部伪造规则并卸载内核模块'));
		o.rmempty = false;

		o = s.option(form.Value, 'fake_domain', _('伪造域名（Host）'),
			_('伪造报文中 HTTP 请求头的 Host 域名，例如 www.speedtest.cn'));
		o.rmempty = false;
		o.placeholder = 'www.speedtest.cn';
		o.datatype = 'hostname';
		o.validate = function(section_id, value) {
			if (!value)
				return _('必须填写伪造域名');
			if (value.length > 200)
				return _('域名过长');
			return true;
		};

		o = s.option(form.Flag, 'target_only', _('仅针对指定目标'),
			_('勾选后，仅当访问下方目标 IP 时进行伪造，其他 IP / 域名访问均不受影响；' +
				'不勾选则对所有出公网 TCP 流量进行伪造。警告：全流量模式会污染经过本机的全部 TCP 会话，' +
				'导致 LuCI / SSH / 下游设备上网全部断连（失联），且无法再从页面撤销，请勿轻易开启'));
		o.rmempty = false;
		o.default = '1';

		o = s.option(form.DynamicList, 'target_ip', _('目标 IP 列表'),
			_('可添加多个目标 IP（回车逐条追加），仅伪造访问这些 IP 的流量，' +
				'支持 IPv4 / IPv6 公网地址，例如 135.224.117.8；' +
				'内网 / 网关 / 环回地址会被拒绝下发'));
		o.rmempty = true;
		o.placeholder = '135.224.117.8';
		o.datatype = 'ipaddr';
		o.depends('target_only', '1');
		/* DynamicList 逐条调用 validate，value 为单个条目 */
		o.validate = function(section_id, value) {
			var parts, first;

			if (!value)
				return true;

			if (value.indexOf(':') < 0) {
				parts = value.split('.');
				first = +parts[0];
				if (first === 0 || first === 10 || first === 127)
					return _('目标不能为环回 / 内网地址：对网关或 LAN 方向伪造会立刻污染 LuCI / SSH 会话导致失联');
				if (first === 172 && +parts[1] >= 16 && +parts[1] <= 31)
					return _('目标不能为内网地址：对网关或 LAN 方向伪造会立刻污染 LuCI / SSH 会话导致失联');
				if (first === 192 && +parts[1] === 168)
					return _('目标不能为内网地址：对网关或 LAN 方向伪造会立刻污染 LuCI / SSH 会话导致失联');
				if (first === 169 && +parts[1] === 254)
					return _('目标不能为链路本地地址');
			} else {
				first = value.toLowerCase();
				if (first === '::1' || /^f[cd]/.test(first) || /^fe[89ab]/.test(first))
					return _('目标不能为环回 / 内网 / 链路本地地址：对网关方向伪造会立刻导致失联');
			}

			return true;
		};

		o = s.option(form.Value, 'target_port', _('目标端口（可选）'),
			_('仅伪造访问该端口的流量，留空表示所有端口'));
		o.rmempty = true;
		o.placeholder = '80';
		o.datatype = 'port';

		o = s.option(form.Flag, 'allow_all', _('允许全流量伪装'),
			_('强制授权「不指定目标」模式：对所有出公网 TCP 会话注入伪造报文。' +
				'这会污染经过本机的全部 TCP 会话（包括 LuCI / SSH / 代理流量），导致失联，' +
				'仅在明确理解风险且能通过 SSH 救援时开启'));
		o.rmempty = false;
		o.default = '0';
		o.depends('target_only', '0');

		o = s.option(form.Value, 'repeat', _('额外重复份数'),
			_('每个触发报文额外注入的重复伪造报文个数（0 - 7），一般保持 0 即可'));
		o.rmempty = false;
		o.placeholder = '0';
		o.default = '0';
		o.datatype = 'range(0,7)';

		return m.render().then(function(node) {
			return E('div', {}, [ statusNode, node ]);
		});
	}
});
