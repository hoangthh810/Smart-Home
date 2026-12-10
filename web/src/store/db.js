// Cài đặt nhà, nhật ký: còn lưu localStorage (sẽ chuyển sang Firestore).
// Cảnh báo: Firestore alerts/{id} – Pi tạo khi có gas (chế độ giả lập thì web tạo), store/auth.js đổ danh sách vào `alerts`.
//   {homeId, room, type, createdAt, resolvedAt, acknowledgedAt, acknowledgedBy, reminders: [{at, by}], emailsSentTo, peakValue, threshold}
//   Admin thêm phần tử vào reminders = "Nhắc nhở" → Pi gửi lại email, popup hiện lại bên user.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useShallow } from 'zustand/react/shallow'
import { addDoc, arrayUnion, collection, doc, updateDoc } from 'firebase/firestore'
import { createSeed } from '../data/seed'
import { DEFAULT_HOME_SETTINGS } from '../data/constants'
import { db as firestore } from '../services/firebase'

const uid = () => Math.random().toString(36).slice(2, 10)
const nowIso = () => new Date().toISOString()
const MAX_LOGS = 500

export const useDb = create(
  persist(
    (set, get) => ({
      ...createSeed(),

      // ---------- Cài đặt nhà ----------
      updateSettings(homeId, patch) {
        set((s) => ({ settings: { ...s.settings, [homeId]: { ...DEFAULT_HOME_SETTINGS, ...s.settings[homeId], ...patch } } }))
      },

      // ---------- Cảnh báo (Firestore) ----------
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
      addLog(entry) {
        set((s) => ({ logs: [{ id: 'l_' + uid(), at: nowIso(), ...entry }, ...s.logs].slice(0, MAX_LOGS) }))
      },

      resetDemo() {
        set(createSeed())
      },
    }),
    {
      name: 'smarthome-db',
      version: 3,
      migrate: (s) => ({ settings: s?.settings ?? {}, logs: s?.logs ?? [] }),
      partialize: (s) => ({ settings: s.settings, logs: s.logs }),
    },
  ),
)

// Cài đặt của 1 nhà (nhà mới chưa lưu cài đặt thì dùng mặc định)
export const settingsOf = (state, homeId) => ({ ...DEFAULT_HOME_SETTINGS, ...state.settings[homeId] })
export const useHomeSettings = (homeId) => useDb(useShallow((s) => settingsOf(s, homeId)))

// Đồng bộ cài đặt, nhật ký giữa các tab
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'smarthome-db') useDb.persist.rehydrate()
  })
}
