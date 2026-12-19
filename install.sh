#!/usr/bin/env bash
set -euo pipefail

REPO="DarthTigerson/vIDE"

os="$(uname -s)"
arch="$(uname -m)"

# Downloads $1 to $2. vIDE's Update page sets VIDE_PROGRESS=1 to get
# "Progress: N%" lines it can draw; a terminal install prints nothing extra.
# If the size can't be read there are simply no progress lines.
download() {
  if [ -z "${VIDE_PROGRESS:-}" ]; then
    curl -fsSL "$1" -o "$2"
    return
  fi

  # The release link redirects, so the file's own length is the last one.
  local size poller status=0
  size="$(curl -fsSIL --max-time 10 "$1" 2>/dev/null | tr -d '\r' | awk 'tolower($1) == "content-length:" { n = $2 } END { print n }' || true)"
  case "$size" in
    '' | 0 | *[!0-9]*)
      curl -fsSL "$1" -o "$2"
      return
      ;;
  esac

  (
    last=-1
    while kill -0 $$ 2>/dev/null; do
      have="$(wc -c 2>/dev/null <"$2" || echo 0)"
      percent=$((have * 100 / size))
      if [ "$percent" -gt 99 ]; then percent=99; fi
      if [ "$percent" -ne "$last" ]; then echo "Progress: $percent%"; fi
      last=$percent
      sleep 0.4
    done
  ) 2>/dev/null &
  poller=$!
  curl -fsSL "$1" -o "$2" || status=$?
  kill "$poller" 2>/dev/null || true
  wait "$poller" 2>/dev/null || true
  if [ "$status" -ne 0 ]; then return "$status"; fi
  echo "Progress: 100%"
}

case "$os" in
  Darwin)
    if [ "$arch" != "arm64" ]; then
      echo "vIDE only ships an Apple Silicon (arm64) build right now — Intel Macs aren't supported yet." >&2
      echo "Track it at https://github.com/$REPO/issues" >&2
      exit 1
    fi

    url="https://github.com/$REPO/releases/latest/download/vIDE-arm64.zip"
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT

    echo "Downloading vIDE..."
    download "$url" "$tmp/vIDE.zip"

    echo "Unpacking vIDE..."
    unzip -q "$tmp/vIDE.zip" -d "$tmp"

    # Swap the new app into place without ever leaving /Applications without
    # a working vIDE.app: the old bundle is renamed aside first and only
    # deleted once the new one is successfully in place, restoring it if the
    # move fails partway through (e.g. disk full).
    cat > "$tmp/swap.sh" <<'SWAP'
#!/usr/bin/env bash
set -euo pipefail
new_app="$1"
touch "$(dirname "$0")/approved" || true
backup="/Applications/.vIDE.app.bak"
rm -rf "$backup"
if [ -e /Applications/vIDE.app ]; then
  mv /Applications/vIDE.app "$backup"
fi
if mv "$new_app" /Applications/vIDE.app; then
  xattr -cr /Applications/vIDE.app
  rm -rf "$backup"
else
  rm -rf /Applications/vIDE.app
  if [ -e "$backup" ]; then
    mv "$backup" /Applications/vIDE.app
  fi
  exit 1
fi
SWAP
    chmod +x "$tmp/swap.sh"

    # /Applications is root:admin 775 — only writable by admins. Try
    # unprivileged first (covers standing admins); if that's not possible,
    # ask macOS for a one-off admin authorization (password/Touch ID) rather
    # than deleting the existing install and hoping. If the user has no
    # admin rights available (e.g. their temporary-admin grant has expired),
    # this fails and exits before anything is touched, so the existing
    # install is left intact and they can retry after re-requesting admin.
    if [ -w /Applications ]; then
      echo "Installing to /Applications..."
      "$tmp/swap.sh" "$tmp/vIDE.app"
    else
      echo "Administrator rights are required to update vIDE in /Applications."
      shell_cmd="$(printf '%q %q' "$tmp/swap.sh" "$tmp/vIDE.app")"
      # Escape for embedding in an AppleScript double-quoted string literal.
      osa_cmd="${shell_cmd//\\/\\\\}"
      osa_cmd="${osa_cmd//\"/\\\"}"
      # osascript returns only once the swap is finished, so the swap leaves a
      # marker when it starts: that's the moment the password was accepted.
      (
        while kill -0 $$ 2>/dev/null; do
          if [ -e "$tmp/approved" ]; then
            echo "Installing to /Applications..."
            break
          fi
          sleep 0.1
        done
      ) &
      watcher=$!
      approved=1
      osascript -e "do shell script \"$osa_cmd\" with administrator privileges" >/dev/null || approved=0
      kill "$watcher" 2>/dev/null || true
      wait "$watcher" 2>/dev/null || true
      if [ "$approved" -eq 0 ] && [ -e "$tmp/approved" ]; then
        echo "vIDE couldn't be moved into /Applications." >&2
        exit 1
      elif [ "$approved" -eq 0 ]; then
        echo "Update cancelled: administrator rights are required." >&2
        echo "Request admin access and re-run the update." >&2
        exit 1
      fi
    fi

    if [ -z "${VIDE_NO_LAUNCH:-}" ]; then
      echo "vIDE installed. Launching..."
      open /Applications/vIDE.app
    else
      echo "vIDE installed."
    fi
    ;;

  Linux)
    if [ "$arch" != "x86_64" ]; then
      echo "vIDE only ships an x86_64 Linux build right now." >&2
      echo "Track it at https://github.com/$REPO/issues" >&2
      exit 1
    fi

    url="https://github.com/$REPO/releases/latest/download/vIDE-x64.tar.gz"
    install_dir="$HOME/.local/share/vide"
    bin_dir="$HOME/.local/bin"
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT

    echo "Downloading vIDE..."
    download "$url" "$tmp/vIDE.tar.gz"

    echo "Installing to $install_dir..."
    rm -rf "$install_dir"
    mkdir -p "$install_dir" "$bin_dir" "$HOME/.local/share/applications"
    tar -xzf "$tmp/vIDE.tar.gz" -C "$install_dir"
    ln -sf "$install_dir/vide" "$bin_dir/vide"

    cat > "$HOME/.local/share/applications/vide.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=vIDE
Exec=$install_dir/vide
Icon=$install_dir/resources/icon.png
Categories=Development;
EOF

    echo "vIDE installed to $install_dir"
    case ":$PATH:" in
      *":$bin_dir:"*) echo "Run 'vide' to launch it, or find it in your application menu." ;;
      *) echo "$bin_dir isn't on your PATH — launch vIDE from your application menu, or add $bin_dir to PATH to run 'vide' directly." ;;
    esac
    ;;

  *)
    echo "Unsupported OS: $os" >&2
    exit 1
    ;;
esac
