#
# Copyright (C) 2026 DAEWRT
#
# This is free software, licensed under the GPL-2.0-or-later.
#

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-oxidns
PKG_VERSION:=0.1.5
PKG_RELEASE:=1
PKG_LICENSE:=GPL-3.0-or-later
PKG_MAINTAINER:=DAEWRT

# vendored from github.com/svenshi/luci-app-oxidns v0.1.5(commit 42f83ad):
# root/ overlay + po/(templates/zh_Hans) 原样收录,
# 仅新增 root/etc/uci-defaults/99_oxidns(固件预装 core,开机自启)。
# 上游升级:重新按 tag 拷贝 root/ 与 po/,并同步本注释。
LUCI_TITLE:=OxiDNS DNS policy engine - LuCI management UI
LUCI_DEPENDS:=+oxidns
PKGARCH:=all

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
