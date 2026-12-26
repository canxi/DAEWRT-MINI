'use strict';
'require view';
'require fs';
'require poll';

var svgGlobe = '<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 64 64">' +
	'<circle cx="32" cy="32" r="30" fill="#bfe3ff"/>' +
	'<circle cx="32" cy="32" r="22" fill="none" stroke="#fff" stroke-width="1.6"/>' +
	'<ellipse cx="32" cy="32" rx="10" ry="22" fill="none" stroke="#fff" stroke-width="1.4"/>' +
	'<path d="M10 32h44M14 22h36M14 42h36" stroke="#fff" stroke-width="1.3" fill="none"/></svg>';

var svgRouter = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="46" viewBox="0 0 72 52">' +
	'<g stroke="#5a6a7a" stroke-width="2.4" stroke-linecap="round" fill="none">' +
	'<path d="M22 20 L16 6"/><path d="M31 17 L29 3"/><path d="M41 17 L43 3"/><path d="M50 20 L56 6"/></g>' +
	'<rect x="12" y="21" width="48" height="18" rx="5" fill="#48586a"/>' +
	'<circle cx="22" cy="30" r="2.4" fill="#7ee37e"/><circle cx="31" cy="30" r="2.4" fill="#7ee37e"/>' +
	'<rect x="40" y="26" width="16" height="8" rx="2" fill="#33414f"/></svg>';

var css = '' +
	// 组件域内统一 border-box:width:100% 含 padding/border,否则 content-box 会把卡片
	// 撑出容器(实测恰好多出 padding36+border2=38px,压到相邻卡片上)
	'.mt-stage,.mt-stage *,.mt-modal,.mt-modal *{box-sizing:border-box}' +
	'.mt-stage{width:min(760px,96%);margin:0 auto;padding:26px 16px 20px;background:#f8fafc;' +
		'border:1px solid #e6ebf2;border-radius:16px;box-shadow:0 2px 12px rgba(30,40,60,.05)}' +
	'.mt-wrap{display:flex;flex-direction:column;align-items:center;width:100%}' +
	'.mt-vline{width:2px;height:18px;background:#cfd6e0}' +
	'.mt-card{position:relative;background:#fff;border:1px solid #e3e8ee;border-radius:14px;padding:14px 18px 10px;' +
		'text-align:center;box-shadow:0 3px 12px rgba(30,40,60,.10);min-width:220px;' +
		'cursor:pointer;display:flex;flex-direction:column;width:100%;flex:1}' +
		'.mt-card.mt-main{width:min(430px,100%);flex:none}' +
	'.mt-badge{position:absolute;top:-9px;right:-9px;min-width:22px;height:22px;line-height:22px;' +
		'border-radius:50%;background:#2f81f7;color:#fff;font-size:12px;font-weight:600}' +
	'.mt-card:hover{border-color:#9fc3e8}' +
	'.mt-card.mt-offline{opacity:.45}' +
	'.mt-name{font-size:15px;font-weight:600;margin-top:6px;max-width:100%;overflow:hidden;' +
		'text-overflow:ellipsis;white-space:nowrap}' +
	'.mt-ip{font-size:12px;color:#8a94a3;margin-top:3px}' +
	'.mt-cap{display:inline-block;font-size:12px;padding:3px 11px;border-radius:999px;' +
		'background:#eef3fb;border:1px solid #d5e1f0;color:#44536a;margin-bottom:6px}' +
	'.mt-cap.good{background:#e8f7ec;border-color:#bfe6c8;color:#256b34}' +
	'.mt-cap.mid{background:#fdf6e3;border-color:#f0e0b0;color:#8a6d1a}' +
	'.mt-cap.bad{background:#fdeceb;border-color:#f0c8c5;color:#9c2b26}' +
	'.mt-cap.wire{background:#e8f7ec;border-color:#bfe6c8;color:#256b34}' +
	'.mt-cap.self{background:#e8f0fe;border-color:#bcd2f5;color:#1a56c4}' +
	'.mt-branch{display:flex;flex-direction:column;align-items:stretch;flex:1 1 0;min-width:0}' +
	'.mt-kids{display:flex;justify-content:center;width:100%;margin-top:22px;align-items:stretch;gap:16px}' +
	'.mt-conn{position:relative;width:100%;height:18px}' +
	'.mt-conn .stub{position:absolute;left:50%;top:0;width:3px;height:18px;background:#7d8da3;border-radius:2px}' +
	'.mt-conn .bar{position:absolute;left:25%;width:50%;top:17px;height:3px;background:#7d8da3;border-radius:2px}' +
	'.mt-rootconn{position:relative;width:min(560px,92%);height:26px}' +
	'.mt-rootconn .up{position:absolute;left:50%;top:0;width:3px;height:26px;background:#7d8da3;border-radius:2px}' +
	'.mt-rootconn .bar{position:absolute;top:25px;height:3px;background:#7d8da3;border-radius:2px}' +
	'.mt-rootconn .down{position:absolute;top:25px;width:3px;height:12px;background:#7d8da3;border-radius:2px}' +
	'.mt-rootconn .down:after{content:"";position:absolute;bottom:-5px;left:-4px;' +
		'border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid #7d8da3}' +
	'.mt-drow{display:flex;justify-content:space-between;font-size:12px;padding:3px 0}' +
	'.mt-drow .sig{color:#8a94a3}' +
	'.mt-list{margin-top:8px;border-top:1px dashed #e3e8ee;padding:5px 2px 2px;text-align:left;font-size:11px;flex:1}' +
	'.mt-lrow{display:flex;justify-content:space-between;gap:8px;line-height:1.7;color:#5a6472}' +
	'.mt-lname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
	'.mt-lrow .r{flex:none;color:#8a94a3}' +
	'.mt-lrow.mt-more{justify-content:center;color:#2f81f7;padding-top:2px}' +
	'.mt-hint{font-size:12px;color:#8a94a3;margin-top:14px;text-align:center}' +
	'.mt-card:active{border-color:#9fc3e8}' +
	'.mt-vjoin{display:none;width:2px;height:16px;background:#cfd6e0;margin:0 auto;flex:none}' +
	'.mt-rootrow{width:min(680px,94%)}' +
	'.mt-modal{position:fixed;inset:0;z-index:2000;background:rgba(20,30,45,.45);' +
		'display:flex;align-items:flex-end;justify-content:center}' +
	'.mt-sheet{background:#fff;width:100%;max-width:560px;max-height:72vh;overflow-y:auto;' +
		'border-radius:18px 18px 0 0;padding:4px 16px 16px;box-shadow:0 -8px 28px rgba(20,30,45,.22)}' +
	'.mt-sheet-head{display:flex;align-items:center;justify-content:space-between;gap:8px;' +
		'padding:12px 0 6px;border-bottom:1px dashed #e3e8ee}' +
	'.mt-sheet-title{font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
	'.mt-close{flex:none;width:32px;height:32px;line-height:30px;text-align:center;font-size:20px;' +
		'color:#8a94a3;cursor:pointer;border-radius:8px;user-select:none}' +
	'.mt-close:hover{background:#f0f3f7;color:#44536a}' +
	'.mt-rows{padding:8px 2px 2px}' +
	'.mt-rows .mt-drow{font-size:13px;padding:5px 0}' +
	'@media (min-width:641px){.mt-modal{align-items:center}' +
		'.mt-sheet{border-radius:14px;padding:4px 20px 16px;max-height:76vh}}' +
	'@media (max-width:640px){' +
		'.mt-stage{width:auto;padding:16px 10px 14px;border-radius:12px}' +
		'.mt-kids{flex-direction:column;align-items:stretch;width:auto;margin-top:0}' +
		'.mt-branch{flex:none;width:auto;align-items:stretch}' +
		'.mt-branch .mt-kids{padding-left:14px}' +
		'.mt-conn,.mt-rootconn{display:none}' +
		'.mt-vjoin{display:block;align-self:center}' +
		'.mt-card{width:100%;min-width:0;padding:12px 12px 9px}' +
		'.mt-badge{top:-8px;right:-6px}' +
		'.mt-list{display:none}' +
		'.mt-name{font-size:16px;max-width:100%}' +
		'.mt-ip{font-size:12px}' +
		'.mt-cap{font-size:12px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}' +
		'.mt-hint{font-size:11px;line-height:1.6}' +
	'}';

return view.extend({
	openNode: null,
	data: null,

	scan: function() {
		return fs.exec('/usr/bin/meshctl-topology').then(function(res) {
			try {
				var out = (res && res.stdout) || '';
				var pos = out.indexOf('{');
				return pos >= 0 ? JSON.parse(out.substring(pos)) : null;
			} catch (e) {
				return null;
			}
		}).catch(function() {
			return null;
		});
	},

	badgeText: function(n) {
		return (n == null || isNaN(n)) ? '?' : String(n);
	},

	capClass: function(n) {
		if (n.link == 'self') return 'self';
		if (n.link == 'wire') return 'wire';
		if (n.link == 'down') return 'bad';
		var sig = parseInt(n.signal, 10);
		if (isNaN(sig)) return 'bad';
		return sig >= -60 ? 'good' : (sig >= -72 ? 'mid' : 'bad');
	},

	capText: function(n) {
		if (n.link == 'self') return _('主路由 · 控制器');
		if (n.link == 'wire') return _('有线回程');
		if (n.link == 'mesh')
			return _('无线回程 · 802.11s') + (n.signal ? (' · %sdBm').format(n.signal) : '');
		return _('离线 / 未收到心跳');
	},

	clientText: function(c) {
		if (c.link == 'wired')
			return _('有线') + (c.port ? '（%s）'.format(c.port) : '');
		return c.signal ? _('无线 · %sdBm').format(c.signal) : _('无线');
	},

	clientShort: function(c) {
		if (c.link == 'wired')
			return c.port || _('有线');
		return c.signal ? _('无线 %sdBm').format(c.signal) : _('无线');
	},

	miniList: function(list) {
		var self = this;
		var MAX = 4;
		var items = list || [];
		var rows = items.slice(0, MAX).map(function(c) {
			var label = c.ip ? '%s（%s）'.format(c.name || c.ip, c.ip) : (c.name || c.mac || '');
			var right = self.clientShort(c);
			if (c.gw)
				// 网关缩写:去掉固定网段前缀(192.168.68.x),右侧信息变短给名称留空间
				right += ' · ' + _('网关 %s').format(String(c.gw).replace(/^192\.168\.68\./, '.'));
			return E('div', { 'class': 'mt-lrow' }, [
				E('span', { 'class': 'mt-lname', 'title': label }, label),
				E('span', { 'class': 'r' }, right)
			]);
		});
		if (items.length > MAX)
			rows.push(E('div', { 'class': 'mt-lrow mt-more' },
				E('span', {}, _('还有 %s 台,点击卡片查看全部').format(items.length - MAX))));
		if (!rows.length)
			rows = [ E('div', { 'class': 'mt-lrow' }, E('span', {}, _('无在线终端'))) ];
		return E('div', { 'class': 'mt-list' }, rows);
	},

	buildRows: function(list) {
		var self = this;
		var rows = (list || []).map(function(c) {
			var label = c.ip ? '%s（%s）'.format(c.name || c.ip, c.ip) : (c.name || c.mac || '');
			var right = self.clientText(c);
			if (c.gw)
				right += ' · ' + _('网关 %s').format(c.gw);
			return E('div', { 'class': 'mt-drow' }, [
				E('span', {}, label),
				E('span', { 'class': 'sig' }, right)
			]);
		});
		if (!rows.length)
			rows = [ E('div', { 'class': 'mt-drow' }, E('span', {}, _('暂无在线终端'))) ];
		return E('div', { 'class': 'mt-rows' }, rows);
	},

	closeDetail: function() {
		this.openNode = null;
		var back = document.getElementById('mt-modal');
		if (back) back.remove();
	},

	findNode: function(key) {
		var d = this.data;
		if (!d) return null;
		if (key == 'main')
			return {
				title: '%s · 在线终端 %s 台'.format(d.main.name || d.main.ip, this.badgeText(d.main.clients)),
				list: d.main.detail
			};
		var nd = (d.nodes || []).filter(function(n) { return n.ip == key; })[0];
		if (!nd) return null;
		return {
			title: '%s（%s）· 在线终端 %s 台'.format(nd.label || nd.ip, nd.ip, this.badgeText(nd.clients)),
			list: nd.detail
		};
	},

	showDetail: function(key) {
		var host = document.getElementById('meshtopo-wrap');
		if (!host) return;
		var back = document.getElementById('mt-modal');
		var info = this.findNode(key);
		if (!info) {
			if (back) this.closeDetail();
			return;
		}
		this.openNode = key;
		if (!back) {
			back = E('div', { 'id': 'mt-modal', 'class': 'mt-modal' });
			back.appendChild(E('div', { 'class': 'mt-sheet' }));
			back.addEventListener('click', function(ev) {
				if (ev.target === back || (ev.target && ev.target.classList.contains('mt-close')))
					this.closeDetail();
			}.bind(this));
			host.parentNode.appendChild(back);
		}
		var sheet = back.firstElementChild;
		while (sheet.firstChild) sheet.removeChild(sheet.firstChild);
		sheet.appendChild(E('div', { 'class': 'mt-sheet-head' }, [
			E('div', { 'class': 'mt-sheet-title' }, info.title),
			E('div', { 'class': 'mt-close', 'title': _('关闭') }, '×')
		]));
		sheet.appendChild(this.buildRows(info.list));
	},

	makeCard: function(node, isMain) {
		var self = this;
		var card = E('div', { 'class': 'mt-card' + (isMain ? ' mt-main' : '') +
			(node.link == 'down' ? ' mt-offline' : '') }, [
			E('div', { 'class': 'mt-badge' }, self.badgeText(node.clients)),
			E('div', {}, svgRouter),
			E('div', { 'class': 'mt-cap ' + (isMain ? 'self' : self.capClass(node)) },
				isMain ? _('主路由 · 控制器') : self.capText(node)),
			E('div', { 'class': 'mt-name' }, isMain ? (node.name || node.ip) : (node.label || node.ip)),
			E('div', { 'class': 'mt-ip' }, node.ip),
			self.miniList(node.detail)
		]);
		card.addEventListener('click', function(ev) {
			ev.stopPropagation();
			self.showDetail(isMain ? 'main' : node.ip);
		});
		return card;
	},

	renderBranch: function(node, children, withConnector) {
		var self = this;
		var box = E('div', { 'class': 'mt-branch' }, [
			E('div', { 'class': 'mt-vjoin' }), this.makeCard(node, false)
		]);
		var kids = children[node.ip] || [];

		if (withConnector !== false && kids.length) {
			box.appendChild(E('div', { 'class': 'mt-conn' }, [
				E('div', { 'class': 'stub' }), E('div', { 'class': 'bar' })
			]));
			var row = E('div', { 'class': 'mt-kids' });
			kids.forEach(function(k) { row.appendChild(self.renderBranch(k, children)); });
			box.appendChild(row);
		}
		return box;
	},

	renderTree: function(d) {
		var self = this;
		this.data = d;
		var wrap = E('div', { 'class': 'mt-wrap' });
		var children = {};

		wrap.appendChild(E('div', { 'style': d.internet === false ? 'opacity:.45' : '' }, svgGlobe));
		wrap.appendChild(E('div', { 'class': 'mt-vline' }));
		wrap.appendChild(this.makeCard(d.main, true));

		(d.nodes || []).forEach(function(n) {
			var p = n.parent || d.main.ip;
			(children[p] = children[p] || []).push(n);
		});

		var roots = children[d.main.ip] || [];
		if (roots.length) {
			var conn = E('div', { 'class': 'mt-rootconn' }, [ E('div', { 'class': 'up' }) ]);
			var left = (50 / roots.length).toFixed(2);
			var width = ((roots.length - 1) * 100 / roots.length).toFixed(2);
			conn.appendChild(E('div', { 'class': 'bar',
				'style': 'left:' + left + '%;width:' + width + '%' }));
			roots.forEach(function(n, i) {
				var pos = ((i + 0.5) * 100 / roots.length).toFixed(2);
				conn.appendChild(E('div', { 'class': 'down', 'style': 'left:' + pos + '%' }));
			});
			wrap.appendChild(conn);

			var row = E('div', { 'class': 'mt-kids mt-rootrow' });
			roots.forEach(function(n) { row.appendChild(self.renderBranch(n, children, false)); });
			wrap.appendChild(row);
		}

		wrap.appendChild(E('div', { 'class': 'mt-hint' },
			_('拓扑由主路由控制器汇总各节点心跳,终端归属来自节点自身上报;网关为 DHCP 实际下发值(含标签动态分配),可能与接入位置不同') +
			(d.internet === false ? ' · ' + _('外网未连接') : '')));
		return E('div', { 'class': 'mt-stage' }, [ wrap ]);
	},

	refresh: function(d) {
		var host = document.getElementById('meshtopo-wrap');
		if (!host || !d) return;
		while (host.firstChild) host.removeChild(host.firstChild);
		host.appendChild(this.renderTree(d));
		if (this.openNode) this.showDetail(this.openNode);
	},

	load: function() {
		return this.scan();
	},

	render: function(data) {
		var self = this;
		var style = E('style', { 'type': 'text/css' }, css);
		var container = E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, _('Mesh 组网拓扑')),
			E('div', { 'class': 'cbi-map-descr' },
				_('控制面架构:主路由为 Controller,分支为 Agent;每 5 秒同步一次心跳,点击卡片查看终端明细')),
			E('div', { 'id': 'meshtopo-wrap' })
		]);

		if (data) container.lastElementChild.appendChild(this.renderTree(data));

		poll.add(function() {
			return self.scan().then(function(d) { self.refresh(d); });
		}, 5);

		return E('div', {}, [ style, container ]);
	}
});
