include $(TOPDIR)/rules.mk

PKG_NAME:=honk
PKG_VERSION:=0.1.0-beta.7
PKG_RELEASE:=1

PKG_MAINTAINER:=DAEWRT
PKG_LICENSE:=AGPL-3.0
PKG_LICENSE_FILES:=LICENSE

include $(INCLUDE_DIR)/package.mk

define Package/honk
  SECTION:=net
  CATEGORY:=Network
  TITLE:=honk-core transparent proxy (dae-compatible, Rust)
  URL:=https://github.com/daeuniverse/honk
  DEPENDS:=+ca-bundle
endef

define Package/honk/description
  honk 是 daeuniverse 用 Rust 重写的透明代理(兼容 dae 配置语法,TC eBPF 数据面)。
  本包提供 init 脚本 / 配置模板 / geodata 更新脚本;二进制由 CI 下载预编译版
  覆盖 /usr/bin/honk-core(WRT-CORE.yml "Update honk Core/Config" 步骤)。
endef

define Package/honk/conffiles
/etc/honk/config.dae
endef

define Package/honk/install
	$(INSTALL_DIR) $(1)/etc/honk $(1)/etc/init.d $(1)/usr/bin
	$(INSTALL_BIN) ./files/etc/init.d/honk $(1)/etc/init.d/
	$(INSTALL_BIN) ./files/etc/init.d/honk-heal $(1)/etc/init.d/
	$(INSTALL_CONF) ./files/etc/honk/config.dae $(1)/etc/honk/
	$(INSTALL_BIN) ./files/usr/bin/honk-boot-heal $(1)/usr/bin/
endef

$(eval $(call BuildPackage,honk))
