'use strict';
'require view';
'require form';
'require fs';
'require uci';
'require ui';

var GW_INIT = '/etc/init.d/gwswitch';

return view.extend({
	load: function() {
		return uci.load('gwswitch');
	},

	/* 关闭 Map 主题自带保存按钮,统一用自绘按钮:parse 收集 UI 值 -> uci.save 写暂存 ->
	 * changes.apply 落盘 -> init.d apply 重编译 */
	handleSaveSettings: function(ev) {
		return this._map.parse().then(function() {
			return uci.save();
		}).then(function() {
			return ui.changes.apply(false);
		}).then(function() {
			return fs.exec(GW_INIT, ['apply']);
		}).then(function() {
			ui.addNotification(null, E('p', {}, _('设置已保存并应用:策略路由已重建')), 'info');
		}).catch(function(e) {
			ui.addNotification(null, E('p', {}, _('保存/应用失败: %s').format(e.message ? e.message : e)), 'error');
		});
	},

	render: function() {
		var self = this;
		var m = new form.Map('gwswitch', null,
			_('旁路网关地址等固定参数,设置一次后通常不再改动;日常查看与设备勾选请用「设备分流」标签页。'));

		/* 关闭 Map 主题自带保存按钮,避免与下方「保存并应用」重复且漏掉 init.d apply */
		m.handleSaveApply = null;
		m.handleSave = null;
		m.handleReset = null;

		var s = m.section(form.NamedSection, 'config', 'gwswitch', _('基本设置'));
		s.addremove = false;

		var o = s.option(form.Flag, 'enabled', _('启用网关分流'),
			_('总开关;关闭并保存后自动卸载策略路由,全部设备回归默认路径。也可在「设备分流」页顶部开关直接切换'));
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

		this._map = m;

		return m.render().then(function(node) {
			return E('div', {}, [
				node,
				E('div', { 'class': 'cbi-page-actions' }, [
					E('button', {
						'class': 'cbi-button cbi-button-action',
						'click': ui.createHandlerFn(self, 'handleSaveSettings')
					}, _('保存并应用'))
				])
			]);
		});
	}
});
