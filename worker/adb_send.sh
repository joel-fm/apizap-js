#!/bin/bash
# ============================================
# ADB SEND - Script humanizado para WhatsApp
# Uso: ./adb_send.sh "5511999999999" "Mensagem aqui"
# ============================================

# Configuração do device ADB (pode ser sobrescrito por variável de ambiente)
DEVICE="${ADB_DEVICE:-192.168.10.221:5555}"

# Parâmetros
PHONE="$1"
MENSAGEM_TEXTO="$2"

# Validação
if [ -z "$PHONE" ] || [ -z "$MENSAGEM_TEXTO" ]; then
  echo "❌ Uso: ./adb_send.sh \"TELEFONE\" \"MENSAGEM\""
  exit 1
fi

# ======= CONFIG DE DIGITAÇÃO HUMANA =======
DELAY_MIN=0.08
DELAY_MAX=0.25

# ======= FUNÇÃO DE DIGITAÇÃO HUMANIZADA =======
digitar_humano() {
  # Remove acentos para compatibilidade
  TEXTO=$(echo "$1" | iconv -f UTF-8 -t ASCII//TRANSLIT 2>/dev/null || echo "$1")

  for (( i=0; i<${#TEXTO}; i++ )); do
    CHAR="${TEXTO:$i:1}"

    if [ "$CHAR" = " " ]; then
      adb -s "$DEVICE" shell input text %s
    elif [ "$CHAR" = $'\n' ]; then
      adb -s "$DEVICE" shell input keyevent 66
    else
      # Escapa caracteres especiais
      ESCAPED=$(printf '%q' "$CHAR")
      adb -s "$DEVICE" shell input text "$ESCAPED"
    fi

    # Delay humanizado aleatório
    DELAY=$(awk -v min=$DELAY_MIN -v max=$DELAY_MAX 'BEGIN{srand(); print min+rand()*(max-min)}')
    sleep "$DELAY"
  done
}

# ======= EXECUÇÃO =======
echo "📱 Abrindo WhatsApp para $PHONE..."

# 1. Abre WhatsApp Business (ou normal - troque w4b por com.whatsapp)
adb -s "$DEVICE" shell am start \
  -a android.intent.action.VIEW \
  -d "https://api.whatsapp.com/send?phone=$PHONE" \
  com.whatsapp

# Aguarda app abrir
sleep 3

# 2. Toca no campo de mensagem (ajuste coordenadas para seu device!)
# Use: adb shell getevent -l para descobrir suas coordenadas
echo "👆 Tocando no campo de texto..."
adb -s "$DEVICE" shell input tap 540 1800
sleep 0.5

# 3. Digita a mensagem de forma humanizada
echo "⌨️ Digitando mensagem..."
digitar_humano "$MENSAGEM_TEXTO"

# 4. Aguarda um pouco
sleep 0.5

# 5. Envia (Enter)
echo "📤 Enviando..."
adb -s "$DEVICE" shell input keyevent 66

sleep 1

echo "✅ Mensagem enviada!"
exit 0

