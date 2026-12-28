#!/bin/sh
# Usage: PC_KEYS=/secure/folder ./sign-release.sh verified-unsigned.apk
set -eu
: "${PC_KEYS:?Directory with mobile.p12 and password.txt required}"
test -f "$1"
apksigner sign --ks "$PC_KEYS/mobile.p12" --ks-key-alias mobile \
  --ks-pass "file:$PC_KEYS/password.txt" --out PushCollector.apk "$1"
apksigner verify --verbose --print-certs PushCollector.apk > certificate.log
grep -F 'Signer #1 certificate SHA-256 digest: 014371b254f8c16af02fbaa29a0e8b2729b280a0c6f458fd3758d81225247323' certificate.log
sha256sum PushCollector.apk
