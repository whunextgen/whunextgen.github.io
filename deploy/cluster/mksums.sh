#!/bin/sh
# 改过这里的文件以后重算校验值；测试会核对
cd "$(dirname "$0")" && shasum -a 256 clain_cluster_sync.py clain-cluster-adduser sudoers.clain-cluster-sync config.ini.example clain-cluster-sync.service clain-cluster-sync.timer > SHA256SUMS
