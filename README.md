# DAEWRT-MINI
高通IPQ60XX平台多机型精简固件包  MINI版
  
  使用说明（honk 配置 / geodata 自动更新 / Mesh 漫游调优 / 排障）：[docs/使用说明.md](docs/使用说明.md)
  
  支持设备：
  - 京东云亚瑟 AX1800 Pro（jdcloud_re-ss-01）
  - 京东云 RE-CS-02（jdcloud_re-cs-02）
  - Link NN6000 v2（link_nn6000-v2）
  
  超强精简，核心组件为 honk 透明代理（dae 配置语法兼容，Rust 实现，官方 daeuniverse feed 源码构建 + LuCI 界面 + doona 面板 :9527），各机型插件略有差异（京东云机型含samba4），详见 `Config/GENERAL-<设备名>.txt`，内存占用仅65%。

  固件集成增强版geoip.dat、geosite.dat,开箱即用，正确配置honk不会报错  
  geodata 自动更新已内置（脚本 /etc/honk/update-geodata.sh，每天 04:30 定时检查、dat 每 7 天最多下载一次，更新后重启 honk 生效；仅烧入带 dat 的机型）

  源码来自：  [VIKINGYFY](https://github.com/VIKINGYFY/OpenWRT-CI) & [davidtall](https://github.com/davidtall/DaeWRT-CI)  
  略微修改，适度精简，确保最大性能发挥。  

  追求更多功能➡️https://github.com/GHNERCH/DAEWRT-AX1800PRO
  
  开启内核eBPF，honk吃鹅优选，建议1GB内存使用（京东云亚瑟为硬改1GB）。
  
  京东云亚瑟AX1800 Pro刷机前请更换分区表和uboot,参考链接: https://www.right.com.cn/forum/thread-8402269-1-1.html；Link NN6000 v2 等其余机型请参考各自的刷机教程            
  
  全系带开源硬件加速。
