#
# Copyright (C) 2026 DAEWRT
#
# This is free software, licensed under the GPL-2.0-or-later.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=oxidns
PKG_VERSION:=1.7.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-3.0-or-later
PKG_MAINTAINER:=DAEWRT

# 预编译二进制包:svenshi/oxidns 官方 musl 静态构建(免 Rust 交叉编译,
# 二进制约 4MB,与 LuCI Core 页安装的是同一 release 资产)。
# 升级 oxidns:改 PKG_VERSION + PKG_HASH(archive 的 sha256,取 release API digest 字段),
# 并同步 Config/oxidns-config.yaml 若有配置变更。
PKG_SOURCE:=oxidns-aarch64-unknown-linux-musl.tar.gz
PKG_SOURCE_URL:=https://github.com/svenshi/oxidns/releases/download/v$(PKG_VERSION)
PKG_HASH:=2e58721f840c3a4f1b92ed953857f14a65d2e825f8072917c262f7e34e2f21bd

# 归档顶层直接是文件(oxidns/config.yaml/webui/),无版本子目录,
# 默认解包即落 $(PKG_BUILD_DIR)。不设 PKGARCH:本机型目标是
# aarch64_cortex-a53(qualcommax/ipq60xx),预编译静态二进制对任意 aarch64 通用,
# 在 Package 定义内用 @aarch64 依赖约束即可

include $(INCLUDE_DIR)/package.mk

define Package/oxidns
  SECTION:=net
  CATEGORY:=Network
  DEPENDS:=@aarch64
  TITLE:=Rust DNS policy engine with TTL cache and split resolution
  URL:=https://github.com/svenshi/oxidns
endef

define Package/oxidns/description
	OxiDNS: plugin-based DNS policy engine (Rust, musl static binary).
	In this firmware it is honk's only DNS upstream (127.0.0.1:5335):
	geosite(cn/douyin/bytedance) -> domestic DoH (223.5.5.5/120.53.53.53, direct),
	otherwise -> foreign DoH (8.8.8.8/1.1.1.1, via honk proxy);
	TTL-aware cache shared by all LAN clients. LuCI UI: luci-app-oxidns.
endef

define Package/$(PKG_NAME)/conffiles
/etc/oxidns/config.yaml
endef

define Build/Compile
endef

define Package/oxidns/install
	$(INSTALL_DIR) $(1)/usr/bin $(1)/usr/share/oxidns $(1)/etc/oxidns
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/oxidns $(1)/usr/bin/oxidns
	$(CP) $(PKG_BUILD_DIR)/webui $(1)/usr/share/oxidns/webui
	$(INSTALL_DATA) ./files/etc/oxidns/config.yaml $(1)/etc/oxidns/config.yaml
endef

$(eval $(call BuildPackage,oxidns))
