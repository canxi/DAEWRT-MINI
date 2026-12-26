#!/bin/bash
. $(dirname "$(realpath "$0")")/function.sh

#机型组网角色:1=mesh 子节点(旁路由,.2/.3 + 关DHCP),0=独立路由(与主同配置,.1,不组mesh)
#各机型 Config/GENERAL-<机型>.txt 中 "# MESH_NODE=y/n" 可覆盖;默认 cs-02 独立、亚瑟/NN6000 组网
MESH_NODE=$(sed -n 's/^#[[:space:]]*MESH_NODE=\(.*\)/\1/p' "$GITHUB_WORKSPACE/Config/GENERAL-${WRT_DEVICE}.txt" 2>/dev/null | tail -n 1)
case "$MESH_NODE" in
	y|1) MESH_NODE=1 ;;
	n|0) MESH_NODE=0 ;;
	*)
		case "$WRT_DEVICE" in
			jdcloud_re-ss-01|link_nn6000-v2) MESH_NODE=1 ;;
			*) MESH_NODE=0 ;;
		esac
		;;
esac

#按角色设定默认 LAN 地址
if [ "$MESH_NODE" = "1" ]; then
	case "$WRT_DEVICE" in
		jdcloud_re-ss-01) LAN_IP="192.168.68.2" ;;
		link_nn6000-v2) LAN_IP="192.168.68.3" ;;
		*) LAN_IP="192.168.68.2" ;;
	esac
else
	LAN_IP="192.168.68.1"
fi

#修改默认主题
sed -i "s/luci-theme-bootstrap/luci-theme-$WRT_THEME/g" $(find ./feeds/luci/collections/ -type f -name "Makefile")
#修改immortalwrt.lan关联IP
sed -i "s/192\.168\.[0-9]*\.[0-9]*/$LAN_IP/g" $(find ./feeds/luci/modules/luci-mod-system/ -type f -name "flash.js")
#添加编译日期标识
sed -i "s/(\(luciversion || ''\))/(\1) + (' \/ DaeWRT-$WRT_DATE')/g" $(find ./feeds/luci/modules/luci-mod-status/ -type f -name "10_system.js")

WIFI_SH=$(find ./target/linux/{mediatek/filogic,qualcommax}/base-files/etc/uci-defaults/ -type f -name "*set-wireless.sh" 2>/dev/null)
WIFI_UC="./package/network/config/wifi-scripts/files/lib/wifi/mac80211.uc"
if [ -f "$WIFI_SH" ]; then
	#修改WIFI名称
	sed -i "s/BASE_SSID='.*'/BASE_SSID='$WRT_SSID'/g" $WIFI_SH
	#修改WIFI密码
	sed -i "s/BASE_WORD='.*'/BASE_WORD='$WRT_WORD'/g" $WIFI_SH
elif [ -f "$WIFI_UC" ]; then
	#修改WIFI名称
	sed -i "s/ssid='.*'/ssid='$WRT_SSID'/g" $WIFI_UC
	#修改WIFI密码
	sed -i "s/key='.*'/key='$WRT_WORD'/g" $WIFI_UC
	#修改WIFI地区
	sed -i "s/country='.*'/country='AU'/g" $WIFI_UC
	#修改WIFI加密
	sed -i "s/encryption='.*'/encryption='psk2+ccmp'/g" $WIFI_UC

	#有线回程 Mesh:三台同 SSID,默认注入 802.11r/k/v 支撑快速漫游
	#(FT-PSK 无需 RADIUS;漫游策略 2026-12-26 起为纯终端 802.11kv 自主漫游,
	# usteer 实测会把死角终端拒成完全无网,已整体移除)
	cat > /tmp/ft_snippet.uc <<'EOF'
		print(`set ${si}.ieee80211r='1'
set ${si}.mobility_domain='0001'
set ${si}.ft_psk_generate_local='1'
set ${si}.ieee80211k='1'
set ${si}.bss_transition='1'

`);
EOF
	sed -i "/config\[name\] = {};/r /tmp/ft_snippet.uc" $WIFI_UC
	rm -f /tmp/ft_snippet.uc
fi

CFG_FILE="./package/base-files/files/bin/config_generate"
#修改默认IP地址（按机型）
sed -i "s/192\.168\.[0-9]*\.[0-9]*/$LAN_IP/g" $CFG_FILE
#修改默认主机名
sed -i "s/hostname='.*'/hostname='$WRT_NAME'/g" $CFG_FILE

#mesh 子节点角色烧录：关闭本机 DHCP，网关/DNS 指向主路由（由 MESH_NODE 决定）
if [ "$MESH_NODE" = "1" ]; then
	mkdir -p ./files/etc/uci-defaults
	cat > ./files/etc/uci-defaults/99_node_role <<'EOF'
#!/bin/sh
# 哑节点角色：本机不提供 DHCP，网关/DNS 指向主路由 192.168.68.1
uci -q set dhcp.lan.ignore='1'
uci -q set network.lan.gateway='192.168.68.1'
# del_list 先清再加，保证保留配置刷机重跑 uci-defaults 时 dns 列表不重复追加
uci -q del_list network.lan.dns='192.168.68.1'
uci -q add_list network.lan.dns='192.168.68.1'
uci -q commit dhcp
uci -q commit network
exit 0
EOF
fi

#所有机型:固化 5G 信道计划(有线回程 Mesh 三节点错开,前置条件见 docs 3.4)
#cs-02=36/HE80 独占 36-48;ss-01=149/HE40 与 nn6000=157/HE40 切分 149-161;
#三块完全不重叠且无 DFS。仅恢复出厂/首刷时生效,运行时改信道(sysupgrade 保留)不受影响
mkdir -p ./files/etc/uci-defaults
case "$WRT_DEVICE" in
	jdcloud_re-cs-02) W5_CH=36;  W5_HT=HE80 ;;
	jdcloud_re-ss-01) W5_CH=149; W5_HT=HE40 ;;
	link_nn6000-v2)   W5_CH=157; W5_HT=HE40 ;;
	*) W5_CH="" ;;
esac
if [ -n "$W5_CH" ]; then
	cat > ./files/etc/uci-defaults/99_wireless_channel <<EOF
#!/bin/sh
for s in \$(uci show wireless 2>/dev/null | sed -n "s/wireless\\.\([^.=]*\)\\.band='5g'/\\1/p"); do
	uci -q set wireless.\$s.channel='$W5_CH'
	uci -q set wireless.\$s.htmode='$W5_HT'
done
uci -q commit wireless
exit 0
EOF
fi

#所有机型:DHCP 租约 1h(网关分流等按租约生效的配置变更,全网传播上限约 30 分钟;
#家用终端规模下续租负载可忽略)
cat > ./files/etc/uci-defaults/99_dhcp_lease <<'EOF'
#!/bin/sh
uci -q set dhcp.lan.leasetime='1h'
uci -q commit dhcp
exit 0
EOF

#所有机型:按编译角色烧入 Mesh 控制面身份(主路由=controller,两个哑节点=agent)
#与 99_node_role 分开,避免独立路由机型漏写 role 导致所有设备都当 agent
#token 读取优先级:机型 Config/GENERAL-<device>.txt > Config/GENERAL.txt > 内置默认值
MESH_TOKEN=$(sed -n 's/^#[[:space:]]*MESH_TOKEN=\(.*\)/\1/p' "$GITHUB_WORKSPACE/Config/GENERAL-${WRT_DEVICE}.txt" 2>/dev/null | tail -n 1)
[ -z "$MESH_TOKEN" ] && MESH_TOKEN=$(sed -n 's/^#[[:space:]]*MESH_TOKEN=\(.*\)/\1/p' "$GITHUB_WORKSPACE/Config/GENERAL.txt" 2>/dev/null | tail -n 1)
[ -z "$MESH_TOKEN" ] && MESH_TOKEN=daewrt-mesh-2026
# 只允许安全字符,防止写进 uci-defaults 时被 shell 展开/注入
case "$MESH_TOKEN" in
	''|*[!A-Za-z0-9_-]*) MESH_TOKEN=daewrt-mesh-2026 ;;
esac
mkdir -p ./files/etc/uci-defaults
if [ "$MESH_NODE" = "1" ]; then
	MESH_ROLE=agent
else
	MESH_ROLE=controller
fi
cat > ./files/etc/uci-defaults/99_mesh_role <<EOF
#!/bin/sh
# Mesh 控制面角色,由固件编译期决定,不靠 IP 尾号猜
uci -q set meshtopo.@config[0].role='$MESH_ROLE'
uci -q set meshtopo.@config[0].controller='192.168.68.1'
uci -q set meshtopo.@config[0].token='$MESH_TOKEN'
uci -q set meshtopo.@config[0].enabled='1'
uci -q commit meshtopo
exit 0
EOF

#主路由(cs-02):nlbwmon 统计数据库放持久路径,重启不丢数据
if [ "$WRT_DEVICE" = "jdcloud_re-cs-02" ]; then
	mkdir -p ./files/etc/uci-defaults
	cat > ./files/etc/uci-defaults/99_main_extras <<'EOF'
#!/bin/sh
[ -f /etc/config/nlbwmon ] || exit 0
mkdir -p /etc/nlbwmon
uci -q set nlbwmon.@nlbwmon[0].database_directory='/etc/nlbwmon'
uci -q commit nlbwmon
[ -x /etc/init.d/nlbwmon ] && /etc/init.d/nlbwmon enable >/dev/null 2>&1
[ -x /etc/init.d/nlbwmon ] && /etc/init.d/nlbwmon start >/dev/null 2>&1
exit 0
EOF
fi

#所有机型:防御性清除 dropbear 的 DirectInterface 绑定
#(实测 NSS 数据路径下该绑定会导致 SSH 对外拒绝连接,表现为 22 端口 RST)
mkdir -p ./files/etc/uci-defaults
cat > ./files/etc/uci-defaults/99_dropbear_guard <<'EOF'
#!/bin/sh
for s in $(uci -q show dropbear 2>/dev/null | cut -d. -f2 | cut -d= -f1 | sort -u); do
	[ -n "$s" ] && uci -q delete "dropbear.$s.DirectInterface"
done
uci -q commit dropbear
exit 0
EOF

#所有机型:代理配置文件属主权限(含订阅凭据,烧入默认 0644 收紧为 0600)
cat > ./files/etc/uci-defaults/99_honk_perm <<'EOF'
#!/bin/sh
[ -f /etc/honk/config.dae ] && chmod 600 /etc/honk/config.dae
exit 0
EOF

vlmcsd_patches="./feeds/packages/net/vlmcsd/patches/"
mkdir -p $vlmcsd_patches && cp -f ../patches/001-fix_compile_with_ccache.patch $vlmcsd_patches

# usteer 已整体移除(2026-12-26):实测漫游中把"当前节点是最强可用 AP"的终端
# 也拒关联/踢线,导致跨房间直接无网。漫游改为纯终端 802.11kv 自主决策,
# hostapd 层的 11r/k/v 注入保留(见上方 ft_snippet)。
# patches/001-usteer-candidate-aware-assoc-kick.patch 不再注入 feed,仅留档。

#修复dropbear
# #sed -i "s/Interface/DirectInterface/" ./package/network/services/dropbear/files/dropbear.config
# sed -i "/Interface/d" ./package/network/services/dropbear/files/dropbear.config
# #拷贝files 文件夹到编译目录
# cp -r ../files ./

#配置文件修改
echo "CONFIG_PACKAGE_luci=y" >> ./.config
echo "CONFIG_LUCI_LANG_zh_Hans=y" >> ./.config
echo "CONFIG_PACKAGE_luci-theme-$WRT_THEME=y" >> ./.config
echo "CONFIG_PACKAGE_luci-app-$WRT_THEME-config=y" >> ./.config

#手动调整的插件
if [ -n "$WRT_PACKAGE" ]; then
	echo -e "$WRT_PACKAGE" >> ./.config
fi

#高通平台调整
DTS_PATH="./target/linux/qualcommax/files/arch/arm64/boot/dts/qcom/"
if [[ $WRT_TARGET == *"QUALCOMMAX"* ]]; then
	#取消nss相关feed
	echo "CONFIG_FEED_nss_packages=n" >> ./.config
	echo "CONFIG_FEED_sqm_scripts_nss=n" >> ./.config
	#设置NSS版本
	echo "CONFIG_NSS_FIRMWARE_VERSION_11_4=n" >> ./.config
	echo "CONFIG_NSS_FIRMWARE_VERSION_12_5=y" >> ./.config
	#开启sqm-nss插件
	echo "CONFIG_PACKAGE_luci-app-sqm=y" >> ./.config
	echo "CONFIG_PACKAGE_sqm-scripts-nss=y" >> ./.config
	#无WIFI配置调整Q6大小
	if [[ "${WRT_CONFIG,,}" == *"wifi"* && "${WRT_CONFIG,,}" == *"no"* ]]; then
		find $DTS_PATH -type f ! -iname '*nowifi*' -exec sed -i 's/ipq\(6018\|8074\).dtsi/ipq\1-nowifi.dtsi/g' {} +
		echo "qualcommax set up nowifi successfully!"
	fi
fi
