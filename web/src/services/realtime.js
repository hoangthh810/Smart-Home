// Lớp kết nối thời gian thực giữa Web và hệ thống (theo mô hình MQTT).
//
// Cấu trúc topic dự kiến (dùng chung cho ESP32, Raspberry Pi và Web):
//   smarthome/{homeId}/{room}/sensors   ESP32 -> Web   {temperature, humidity, gas?, presence}
//   smarthome/{homeId}/{room}/state     ESP32 -> Web   {nodeId, mode, devices: {light, fan, buzzer}, alarm}
//                                                      nodeId: ID (1–10) cài bằng nút SET trên node, hiện trên LCD
//   smarthome/{homeId}/{room}/cmd       Web -> Pi/ESP32 {mode} | {device, value}
//   smarthome/{homeId}/{room}/event     {actor, action} nhật ký thao tác tự động – chỉ ở giả lập (Pi ghi thẳng Firestore)
//   smarthome/{homeId}/{room}/alert     Pi -> Web      {event: start|end, type: 'gas', ...}
//
//   smarthome/{homeId}/{room}/config    Pi -> ESP32    {gasThreshold, offDelaySec}  (retained, từ cài đặt nhà)
//
// Web không nói MQTT trực tiếp: Pi (gateway/) chép các bản tin trên sang Realtime Database
//   live/{homeId}/{room}/{sensors|state|alert}   Pi ghi (kèm ts = giờ máy chủ), web nghe
//   cmd/{homeId}/{room}                          web ghi lệnh, Pi chuyển xuống ESP32
// Cài đặt nhà (ngưỡng, email, hẹn giờ) nằm ở Firestore settings/{homeId}, Pi đọc trực tiếp.
// Chưa cấu hình Realtime Database hoặc VITE_REALTIME=mock → dùng MockClient (giả lập).
import { onValue, ref, serverTimestamp, set } from 'firebase/database'
import { rtdb } from './firebase'
import { createSimulator } from './simulator'
import { ROOM_IDS } from '../data/constants'

export const USE_SIMULATOR = !rtdb || import.meta.env.VITE_REALTIME === 'mock'

export const topic = (homeId, room, kind) => `smarthome/${homeId}/${room}/${kind}`

function createFirebaseClient(homeId) {
  const listeners = new Set()
  const since = Date.now()
  const offs = ROOM_IDS.flatMap((room) =>
    ['sensors', 'state', 'alert'].map((kind) =>
      onValue(
        ref(rtdb, `live/${homeId}/${room}/${kind}`),
        (snap) => {
          const payload = snap.val()
          if (!payload) return
          if (kind === 'alert' && payload.ts < since) return // bản tin cũ đã xử lý lúc trước
          listeners.forEach((fn) => fn(topic(homeId, room, kind), payload))
        },
        (e) => console.error(`Không đọc được live/${homeId}/${room}/${kind}`, e),
      ),
    ),
  )

  return {
    onMessage: (fn) => listeners.add(fn),
    publish(t, payload) {
      const [, , room] = t.split('/')
      set(ref(rtdb, `cmd/${homeId}/${room}`), { ...payload, ts: serverTimestamp() }).catch((e) =>
        console.error('Không gửi được lệnh', e),
      )
    },
    end: () => {
      offs.forEach((off) => off())
      listeners.clear()
    },
  }
}

function createMockClient(homeId, getSettings) {
  const listeners = new Set()
  const simulator = createSimulator({
    getSettings,
    emit: (room, kind, payload) => {
      const t = topic(homeId, room, kind)
      listeners.forEach((fn) => fn(t, payload))
    },
  })

  return {
    onMessage: (fn) => listeners.add(fn),
    publish(t, payload) {
      const [, , room, kind] = t.split('/')
      if (kind === 'cmd') simulator.handleCommand(room, payload)
    },
    end: () => {
      simulator.stop()
      listeners.clear()
    },
    simulator,
  }
}

let client = null
let currentHomeId = null

export function connect(homeId, { getSettings, onMessage }) {
  disconnect()
  currentHomeId = homeId
  client = USE_SIMULATOR ? createMockClient(homeId, getSettings) : createFirebaseClient(homeId)
  client.onMessage((t, payload) => {
    const [, , room, kind] = t.split('/')
    onMessage({ room, kind, payload })
  })
}

export function disconnect() {
  client?.end()
  client = null
  currentHomeId = null
}

export function sendCommand(room, payload) {
  if (!client) return
  client.publish(topic(currentHomeId, room, 'cmd'), payload)
}

// Chỉ dành cho giai đoạn giả lập
export function getSimState(room) {
  return client?.simulator?.getSimState(room) ?? { gasLeak: false, presenceOverride: null, nodeId: 1 }
}
