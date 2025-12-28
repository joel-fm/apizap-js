/**
 * Gerenciador de estado dos devices
 * Mantém informações sobre cada device conectado
 */

const devices = {};

// Estados possíveis do device
const DEVICE_STATUS = {
  IDLE: 'idle',           // Disponível para tasks
  BUSY: 'busy',           // Executando uma task
  OFFLINE: 'offline',     // Desconectado
  ERROR: 'error'          // Em estado de erro
};

/**
 * Registra ou atualiza um device
 */
function registerDevice(deviceId, info = {}) {
  devices[deviceId] = {
    id: deviceId,
    status: DEVICE_STATUS.IDLE,
    lastSeen: new Date().toISOString(),
    registeredAt: devices[deviceId]?.registeredAt || new Date().toISOString(),
    ...info
  };
  return devices[deviceId];
}

/**
 * Atualiza o status de um device
 */
function updateDeviceStatus(deviceId, status) {
  if (!devices[deviceId]) {
    registerDevice(deviceId);
  }
  devices[deviceId].status = status;
  devices[deviceId].lastSeen = new Date().toISOString();
  return devices[deviceId];
}

/**
 * Registra heartbeat do device (worker está vivo)
 */
function heartbeat(deviceId, info = {}) {
  if (!devices[deviceId]) {
    registerDevice(deviceId, info);
  }
  devices[deviceId].lastSeen = new Date().toISOString();
  devices[deviceId] = { ...devices[deviceId], ...info };
  return devices[deviceId];
}

/**
 * Atualiza info do device (bateria, rede, etc)
 */
function updateDeviceInfo(deviceId, deviceInfo = {}, busy = false, currentTaskId = null) {
  if (!devices[deviceId]) {
    registerDevice(deviceId);
  }
  
  devices[deviceId].lastSeen = new Date().toISOString();
  devices[deviceId].deviceInfo = deviceInfo;
  devices[deviceId].busy = busy;
  devices[deviceId].currentTaskId = currentTaskId;
  
  // Atualiza status baseado no busy
  if (busy) {
    devices[deviceId].status = DEVICE_STATUS.BUSY;
  } else {
    devices[deviceId].status = DEVICE_STATUS.IDLE;
  }
  
  return devices[deviceId];
}

/**
 * Retorna estatísticas dos devices
 */
function getStats() {
  const deviceList = Object.values(devices);
  return {
    total: deviceList.length,
    online: deviceList.filter(d => {
      const lastSeen = new Date(d.lastSeen);
      const now = new Date();
      return (now - lastSeen) < 60000; // Online se visto nos últimos 60s
    }).length,
    busy: deviceList.filter(d => d.status === DEVICE_STATUS.BUSY).length,
    idle: deviceList.filter(d => d.status === DEVICE_STATUS.IDLE).length
  };
}

/**
 * Retorna um device específico
 */
function getDevice(deviceId) {
  return devices[deviceId] || null;
}

/**
 * Retorna todos os devices
 */
function getAllDevices() {
  return { ...devices };
}

/**
 * Verifica se o device está disponível para tasks
 */
function isDeviceAvailable(deviceId) {
  const device = devices[deviceId];
  if (!device) return true; // Device novo, considera disponível
  return device.status === DEVICE_STATUS.IDLE;
}

/**
 * Remove um device
 */
function removeDevice(deviceId) {
  delete devices[deviceId];
}

module.exports = {
  DEVICE_STATUS,
  registerDevice,
  updateDeviceStatus,
  heartbeat,
  updateDeviceInfo,
  getDevice,
  getAllDevices,
  isDeviceAvailable,
  removeDevice,
  getStats
};
