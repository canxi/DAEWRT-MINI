include $(TOPDIR)/rules.mk
include $(INCLUDE_DIR)/kernel.mk

PKG_NAME:=nf_deaf
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0

include $(INCLUDE_DIR)/package.mk

define KernelPackage/nf-deaf
	SUBMENU:=Netfilter Extensions
	TITLE:=nf_deaf Netfilter postrouting hook
	FILES:=$(PKG_BUILD_DIR)/nf_deaf.ko
	KCONFIG:=
	# 禁止随系统启动自动加载：netfilter 钩子常驻内核属于高危行为，
	# 仅由 /etc/init.d/nf_deaf 在开关开启时 modprobe 按需加载
	AUTOLOAD:=
endef

define KernelPackage/nf-deaf/description
	Netfilter postrouting hook module for TCP traffic faking.
	Not autoloaded at boot; loaded on demand by /etc/init.d/nf_deaf.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
	$(CP) ./src/* $(PKG_BUILD_DIR)/
endef

define Build/Compile
	+$(KERNEL_MAKE) M=$(PKG_BUILD_DIR) modules
endef

$(eval $(call KernelPackage,nf-deaf))
