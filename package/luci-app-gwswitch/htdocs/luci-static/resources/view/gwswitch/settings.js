'use strict';
'require view';
'require form';
'require fs';

var GW_INIT = '/etc/init.d/gwswitch';

return view.extend({
	handleSaveApply: function(ev, mode) {
		return this.super('handleSaveApply', [ev, mode]).then(function() {
			return fs.exec(GW_INIT, ['apply']).catch(function() {});
		});
	},

	render: function() {
		var m = new form.Map('gwswitch', null,
			_('旁路网关地址等固定参数,设置一次后通常不再改动;日常查看与设备勾选请用「设备分流」标签页。保存并应用后自动重编译 dnsmasq 分流配置。'));

		var s = m.section(form.NamedSection, 'config', 'gwswitch', _('基本设置'));
		s.addremove = false;

		var o;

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

		return m.render();
	}
});
