# Build environment for the Linux packages of Altar Studio and Altar Studio Autopilot (Tauri v2).
# Ubuntu 22.04 keeps the glibc baseline low, so the .deb/.rpm/AppImage run on 22.04 and newer
# distributions. Built and used by scripts/linux/release-linux.sh.
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential curl wget file ca-certificates xz-utils pkg-config patchelf \
      libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
      libasound2-dev \
    && rm -rf /var/lib/apt/lists/*

# Same Node as the macOS build, verified against nodejs.org's published checksums.
ARG NODE_VERSION=24.19.0
RUN set -eux; \
    case "$(dpkg --print-architecture)" in amd64) n=x64 ;; arm64) n=arm64 ;; *) exit 1 ;; esac; \
    f="node-v${NODE_VERSION}-linux-${n}.tar.xz"; \
    cd /tmp; \
    curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/${f}"; \
    curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"; \
    grep " ${f}\$" SHASUMS256.txt | sha256sum -c -; \
    tar -xJf "${f}" -C /usr/local --strip-components=1; \
    rm -f "/tmp/${f}" /tmp/SHASUMS256.txt; \
    node --version

# Same Rust toolchain as the macOS build.
ARG RUST_VERSION=1.98.1
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain "${RUST_VERSION}" --no-modify-path \
    && rustc --version
