#!/bin/bash
# ============================================
# Clone Worker - Replica worker para novo device
# Uso: ./clone_worker.sh <device_id> <adb_device>
# ============================================

DEVICE_ID="$1"
ADB_DEVICE="$2"
DISPATCHER_URL="${3:-http://192.168.10.61:3000}"

if [ -z "$DEVICE_ID" ] || [ -z "$ADB_DEVICE" ]; then
  echo "❌ Uso: ./clone_worker.sh <device_id> <adb_device> [dispatcher_url]"
  echo ""
  echo "Exemplo:"
  echo "  ./clone_worker.sh device_002 192.168.10.222:5555"
  echo "  ./clone_worker.sh device_003 192.168.10.223:5555 http://192.168.10.61:3000"
  exit 1
fi

# Diretório base (onde este script está)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="$(dirname "$SCRIPT_DIR")/worker-${DEVICE_ID}"

echo "📦 Clonando worker para: $TARGET_DIR"

# Cria diretório
mkdir -p "$TARGET_DIR"

# Copia arquivos
cp "$SCRIPT_DIR/package.json" "$TARGET_DIR/"
cp "$SCRIPT_DIR/worker.js" "$TARGET_DIR/"
cp "$SCRIPT_DIR/adb_send.sh" "$TARGET_DIR/"

# Cria config.json personalizado
cat > "$TARGET_DIR/config.json" << EOF
{
  "device_id": "${DEVICE_ID}",
  "adb_device": "${ADB_DEVICE}",
  "dispatcher_url": "${DISPATCHER_URL}",
  "poll_interval_ms": 1500,
  "retry_max": 3
}
EOF

echo "✅ Worker clonado!"
echo ""
echo "Para iniciar:"
echo "  cd $TARGET_DIR"
echo "  npm install"
echo "  npm start"

