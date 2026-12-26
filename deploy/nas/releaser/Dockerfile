# 正则上线服务的运行环境：官方 docker CLI（带 compose 插件）加 git、curl、jq。
# 在 NAS 上构建一次：docker build -t zhengze-releaser:1 /volume1/homes/clain/docker/zhengze/releaser
# 镜像里不放脚本：脚本从 NAS 上固定位置只读挂进来（见 README）
FROM docker:27-cli
RUN apk add --no-cache bash git curl jq coreutils tzdata
ENV TZ=Asia/Shanghai
ENTRYPOINT ["bash"]
