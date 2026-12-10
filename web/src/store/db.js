// Dữ liệu nhà trên Firestore (store/auth.js đổ vào đây bằng onSnapshot):
//   settings/{homeId}            cài đặt nhà: ngưỡng, email nhận cảnh báo, hẹn giờ (schedules) – Pi đọc để gửi xuống node
//   homes/{homeId}/logs/{id}     nhật ký {homeId, room, actor, action, at} – web ghi thao tác người dùng,
//                                Pi ghi thao tác hệ thống (Auto, nút trên node, gas, hẹn giờ, mất kết nối)
//   alerts/{id}                  cảnh báo gas – Pi tạo khi có gas (chế độ giả lập thì web tạo)
//     {homeId, room, type, createdAt, resolvedAt, acknowledgedAt, acknowledgedBy, reminders: [{at, by}], emailsSentTo, peakValue, threshold}
//     Admin thêm phần tử vào reminders = "Nhắc nhở" → Pi gửi lại email, popup hiện lại bên user.
//   homes/{homeId}/history/{id}  lịch sử cảm biến mỗi 10 phút (Pi ghi) – đọc ở trang Lịch sử
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { addDoc, arrayUnion, collection, doc, setDoc, updateDoc } from 'firebase/firestore'
import { DEFAULT_HOME_SETTINGS } from '../data/constants'
import { db as firestore } from '../services/firebase'

const nowIso = () => new Date().toISOString()

export const useDb = create((_, get) => ({
  // ---------- Cài đặt nhà ----------
  settings: {}, // homeId -> cài đặt (chưa có thì dùng DEFAULT_HOME_SETTINGS)
  settingsLoaded: false,
  updateSettings(homeId, patch) {
    return setDoc(doc(firestore, 'settings', homeId), patch, { merge: true })
  },

  // ---------- Cảnh báo ----------
  alerts: [],
  addAlert(data) {
    return addDoc(collection(firestore, 'alerts'), {
      type: 'gas',
      createdAt: nowIso(),
      resolvedAt: null,
      acknowledgedAt: null,
      acknowledgedBy: null,
      reminders: [],
      emailsSentTo: [],
      ...data,
    })
  },
  updateAlert(id, patch) {
    return updateDoc(doc(firestore, 'alerts', id), patch)
  },
  acknowledgeAlert(id, byName) {
    return get().updateAlert(id, { acknowledgedAt: nowIso(), acknowledgedBy: byName })
  },
  remindAlert(id, byName) {
    return get().updateAlert(id, { reminders: arrayUnion({ at: nowIso(), by: byName }) })
  },

  // ---------- Nhật ký hoạt động ----------
  logs: [], // mới nhất trước
  addLog({ homeId, ...entry }) {
    addDoc(collection(firestore, 'homes', homeId, 'logs'), { homeId, at: nowIso(), ...entry }).catch((e) =>
      console.error('Không ghi được nhật ký', e),
    )
  },
}))

// Cài đặt của 1 nhà (nhà mới chưa lưu cài đặt thì dùng mặc định)
export const settingsOf = (state, homeId) => ({ ...DEFAULT_HOME_SETTINGS, ...state.settings[homeId] })
export const useHomeSettings = (homeId) => useDb(useShallow((s) => settingsOf(s, homeId)))
