#
# Copyright (C) 2026 DAEWRT
#
# This is free software, licensed under the GPL-2.0-or-later.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=dae-boot-heal
PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-or-later

PKGARCH:=all

include $(INCLUDE_DIR)/package.mk

define Package/dae-boot-heal
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=dae eBPF boot-time self-heal
  DEPENDS:=+dae
endef

define Package/dae-boot-heal/description
  开机末段探活 dae 的 tc/eBPF 挂载,失效则自动 restart。
  修复开机竞态:dae init 早于 netifd 就绪时钩子静默失效,
  进程活着但 LAN 转发流量绕过代理直连(cs-02 刷机首启实测踩坑)。
endef

define Build/Prepare
endef

define Build/Compile
endef

define Package/dae-boot-heal/install
	$(INSTALL_DIR) $(1)/usr/bin $(1)/etc/init.d
	$(INSTALL_BIN) ./files/usr/bin/dae-boot-heal $(1)/usr/bin/
	$(INSTALL_BIN) ./files/etc/init.d/dae-heal $(1)/etc/init.d/
endef

$(eval $(call BuildPackage,dae-boot-heal))
