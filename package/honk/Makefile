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

# 二进制由 CI 预编译下发(WRT-CORE.yml 下载 honk-core 覆盖 files/usr/bin/honk-core,
# 构建 files/ 目录整体并入 rootfs),本包只安装 init/配置/自愈脚本,无源码可编译。
# 不空覆盖 Build/Compile 时,构建系统会在空的 build_dir/honk-$(PKG_VERSION) 里
# 跑默认 make,报 "No targets specified and no makefile found" 直接构建失败。
define Build/Prepare
endef

define Build/Compile
endef

define Package/honk/install
	$(INSTALL_DIR) $(1)/etc/honk $(1)/etc/init.d $(1)/usr/bin
	$(INSTALL_BIN) ./files/etc/init.d/honk $(1)/etc/init.d/
	$(INSTALL_BIN) ./files/etc/init.d/honk-heal $(1)/etc/init.d/
	$(INSTALL_CONF) ./files/etc/honk/config.dae $(1)/etc/honk/
	$(INSTALL_BIN) ./files/usr/bin/honk-boot-heal $(1)/usr/bin/
endef

$(eval $(call BuildPackage,honk))
