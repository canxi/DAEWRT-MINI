#!/bin/sh
# /etc/honk/update-geodata.sh —— honk geodata 自动更新（固件预置，每天 04:30 由 crond 触发）
#
# 原理：honk 按 DAE_LOCATION_ASSET → global.data_dir(/var/lib/honk) → /var/share/honk
#       → 当前目录 → /usr/local/share/honk → /usr/share/honk → /usr/local/share/dae
#       → /usr/share/dae → /etc/dae 的顺序搜索 geoip.dat / geosite.dat（doc/reference/cli.md）。
#       固件把 Loyalsoldier dat 烧在 /usr/share/honk/（只读分区作兜底）；更新脚本把最新 dat
#       落到同一路径（写入落入 overlay 可写层，跨 sysupgrade 持久），启动时自动压过内置版本。
#       注意：init 脚本不设 DAE_LOCATION_ASSET——该变量优先级最高，若指向 ROM 路径
#       （如 /usr/share/dae）会永远压制更新文件。
# 生效：dat 替换后 /etc/init.d/honk restart（honk 的 dat 在启动时加载，SIGHUP 不重读 dat）；
#       订阅节点由 honk 自身周期刷新（assets.subscription.interval，默认 24h），无需脚本干预。
# 节流：dat 下载每 FRESH_DAYS 天最多一次（戳记 /usr/share/honk/.geodata_stamp），
#       其余执行不做任何事（订阅刷新已内置，与旧 dae 方案的"每日热重载刷订阅"不同）。

HONK_SHARE="/usr/share/honk"
TMP_DIR="/tmp/honk-geodata"
STAMP="$HONK_SHARE/.geodata_stamp"
TAG="honk-geodata"
FRESH_DAYS=7

# 下载源：第一个为 GitHub 直连（在路由器上按 honk 分流自动走代理出去）；
# 其余为直连兜底镜像，全部失效时自行替换
MIRRORS="
https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download
https://gh-proxy.com/https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download
https://ghfast.top/https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download
"

log() { logger -t "$TAG" "$*"; echo "$*"; }

# honk 未安装就不折腾（避免在不用 honk 的机器上白下载 27MB）
[ -x /etc/init.d/honk ] || { log "honk 未安装，跳过"; exit 0; }

download() {   # $1 = geoip.dat / geosite.dat
    local f="$1" m size want got
    for m in $MIRRORS; do
        rm -f "$TMP_DIR/$f" "$TMP_DIR/$f.sum"
        if wget -q -T 30 -O "$TMP_DIR/$f" "$m/$f"; then
            size=$(wc -c < "$TMP_DIR/$f" 2>/dev/null)
            case "$size" in ''|*[!0-9]*) size=0;; esac
            [ "$size" -lt 1000000 ] && { log "$f: 下载不完整(${size}B, $m)"; continue; }
            if wget -q -T 15 -O "$TMP_DIR/$f.sum" "$m/$f.sha256sum"; then
                want=$(awk '{print $1}' "$TMP_DIR/$f.sum" 2>/dev/null)
                got=$(sha256sum "$TMP_DIR/$f" 2>/dev/null | awk '{print $1}')
                if [ -n "$want" ] && [ -n "$got" ] && [ "$want" != "$got" ]; then
                    log "$f: sha256 校验失败($m)"
                    continue
                fi
            fi
            return 0
        fi
    done
    return 1
}

[ -d "$HONK_SHARE" ] || mkdir -p "$HONK_SHARE"
mkdir -p "$TMP_DIR"

now=$(date +%s)
last=0
[ -f "$STAMP" ] && { last=$(cat "$STAMP" 2>/dev/null); case "$last" in ''|*[!0-9]*) last=0;; esac; }

if [ "$last" -gt 0 ] && [ $((now - last)) -lt $((FRESH_DAYS * 86400)) ]; then
    log "dat 距上次下载不足 ${FRESH_DAYS} 天，无需更新"
else
    ok=0
    updated=0
    for f in geoip.dat geosite.dat; do
        if download "$f"; then
            if cmp -s "$TMP_DIR/$f" "$HONK_SHARE/$f"; then
                log "$f: 内容未变化"
            else
                mv -f "$TMP_DIR/$f" "$HONK_SHARE/$f" && { log "$f: 已更新"; updated=1; }
            fi
            ok=$((ok + 1))
        else
            log "$f: 所有下载源均失败，保留现有文件"
        fi
        rm -f "$TMP_DIR/$f" "$TMP_DIR/$f.sum"
    done
    # 两个文件都成功拿到才写戳记，否则明天整点再试
    [ "$ok" -eq 2 ] && echo "$now" > "$STAMP"
fi
rm -rf "$TMP_DIR"

# honk 启动时加载 dat，SIGHUP 不重读：仅在实际更新过文件时重启生效
# 运行检测用 pgrep(官方 honk 包的 init 无 running 子命令);只在实际运行时 restart,
# 避免把用户手动停掉/禁用的服务又拉起来
if [ "$updated" = "1" ]; then
    if pgrep -x honk-core >/dev/null 2>&1; then
        if /etc/init.d/honk restart; then
            log "honk 已重启加载新 dat"
        else
            log "honk 重启失败，可查看 logread | grep honk"
        fi
    else
        log "honk 未在运行，新 dat 将在下次启动时生效"
    fi
fi

# oxidns 的 geosite 直接引用 /usr/share/honk/geosite.dat（honk dns 的唯一上游），
# dat 实际更新过时热重载 oxidns 同步加载新分类（SIGHUP，不断 DNS 服务）
if [ "$updated" = "1" ]; then
    if pgrep -x oxidns >/dev/null 2>&1; then
        if /etc/init.d/oxidns reload; then
            log "oxidns 已重载新 geosite"
        else
            log "oxidns 重载失败，可查看 logread | grep oxidns"
        fi
    else
        log "oxidns 未在运行，跳过重载"
    fi
fi

exit 0
