#
# Copyright (C) 2026 DAEWRT
#
# This is free software, licensed under the GPL-2.0-or-later.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-gwswitch
PKG_VERSION:=2.0.0
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-or-later

LUCI_TITLE:=Per-device gateway steering via policy routing (bypass gateway by MAC)
LUCI_DEPENDS:=+rpcd-mod-file
PKGARCH:=all

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
