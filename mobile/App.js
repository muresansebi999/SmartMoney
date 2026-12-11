import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Client } from "@stomp/stompjs";
import AsyncStorage from "@react-native-async-storage/async-storage";

/* ───────────────────────── config ───────────────────────── */

const HOST = "192.168.0.232";
const API_BASE = `http://${HOST}:8080/api`;
const WS_BROKER_URL = `ws://${HOST}:8080/ws-updates`;
const SESSION_KEY = "smartmoney.user";
const ANDROID_WINDOW_RESIZES = false;

const C = {
  bg: "#F4F6F8",
  surface: "#FFFFFF",
  ink: "#0F172A",
  sub: "#64748B",
  line: "#E5E9EF",
  brand: "#0F766E",
  brandSoft: "#E3F3F0",
  danger: "#B42318",
  dangerSoft: "#FDECEA",
};

const CAT_COLORS = [
  "#0F766E",
  "#2563EB",
  "#B45309",
  "#7C3AED",
  "#BE185D",
  "#4D7C0F",
  "#0369A1",
  "#9A3412",
];

const SUGGESTIONS = [
  "Cât am cheltuit luna asta?",
  "Care este cea mai mare categorie?",
  "Unde cheltuiesc cel mai mult?",
  "Cum stau cu bugetele luna asta?",
  "Dă-mi un sfat ca să economisesc",
];

const MONTHS = ["ian", "feb", "mar", "apr", "mai", "iun", "iul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_COL_W = 44;
const MONTH_NAMES = [
  "Ianuarie", "Februarie", "Martie", "Aprilie", "Mai", "Iunie",
  "Iulie", "August", "Septembrie", "Octombrie", "Noiembrie", "Decembrie",
];

function periodQuery(p) {
  return p === "all" ? "?all=true" : `?year=${p.y}&month=${p.m}`;
}

/* ───────────────────────── helpers ───────────────────────── */

async function fetchWithTimeout(url, options = {}, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function colorFor(name) {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CAT_COLORS[h % CAT_COLORS.length];
}

function money(v) {
  const n = Number(v);
  if (!isFinite(n)) return "0,00";
  const [i, d] = Math.abs(n).toFixed(2).split(".");
  return (n < 0 ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + d;
}

function toDate(v) {
  if (!v) return null;
  if (Array.isArray(v)) {
    const [y, m, d, h = 0, mi = 0] = v;
    return new Date(y, m - 1, d, h, mi);
  }
  const dt = new Date(String(v).replace(/(\.\d{3})\d+/, "$1"));
  return isNaN(dt.getTime()) ? null : dt;
}

function dayLabel(d) {
  if (!d) return "";
  const pad = (x) => String(x).padStart(2, "0");
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return `Azi, ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Ieri, ${time}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${time}`;
}

/* ───────────────────────── small components ───────────────────────── */

function Toast({ toast, onHide }) {
  const y = useRef(new Animated.Value(-90)).current;

  useEffect(() => {
    if (!toast) return undefined;
    Animated.timing(y, { toValue: 0, duration: 220, useNativeDriver: true }).start();
    const t = setTimeout(
      () => {
        Animated.timing(y, { toValue: -90, duration: 200, useNativeDriver: true }).start(() =>
          onHide(toast.id)
        );
      },
      toast.type === "error" ? 5000 : 3000
    );
    return () => clearTimeout(t);
  }, [toast?.id]);

  if (!toast) return null;
  const isError = toast.type === "error";
  return (
    <Animated.View style={[styles.toastWrap, { transform: [{ translateY: y }] }]}>
      <Pressable
        onPress={() => onHide(toast.id)}
        style={[styles.toast, isError ? styles.toastError : styles.toastOk]}
      >
        <Text style={[styles.toastText, isError && { color: C.danger }]}>{toast.text}</Text>
      </Pressable>
    </Animated.View>
  );
}

function TypingDots() {
  const vals = useRef([0, 1, 2].map(() => new Animated.Value(0.3))).current;
  useEffect(() => {
    const loops = vals.map((a, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 160),
          Animated.timing(a, { toValue: 1, duration: 320, useNativeDriver: true }),
          Animated.timing(a, { toValue: 0.3, duration: 320, useNativeDriver: true }),
          Animated.delay((2 - i) * 160),
        ])
      )
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, []);
  return (
    <View style={styles.bubbleRow}>
      <View style={[styles.bubble, styles.bubbleAi, styles.typing]}>
        {vals.map((a, i) => (
          <Animated.View key={i} style={[styles.typingDot, { opacity: a }]} />
        ))}
      </View>
    </View>
  );
}

function Segmented({ options, value, onChange }) {
  return (
    <View style={styles.segmented}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            style={[styles.segItem, active && styles.segItemActive]}
            onPress={() => onChange(o.value)}
          >
            <Text style={[styles.segText, active && styles.segTextActive]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Avatar({ item, icon }) {
  if (item.kind === "receipt") {
    return (
      <View style={[styles.avatar, { backgroundColor: C.brandSoft }]}>
        <Text style={styles.avatarText}>🧾</Text>
      </View>
    );
  }
  const color = colorFor(item.categoryName);
  return (
    <View style={[styles.avatar, { backgroundColor: color + "22" }]}>
      <Text style={[styles.avatarText, { color }]}>
        {icon || (item.title || "?").charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

function ActivityRow({ item, expanded, onToggle, onEdit, onDelete, deleting, icon }) {
  const hasItems = item.kind === "receipt" && Array.isArray(item.items) && item.items.length > 0;
  const canDelete = item.id !== undefined && item.id !== null;
  return (
    <Pressable
      onPress={onToggle}
      onLongPress={canDelete && !deleting ? onDelete : undefined}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.row,
        pressed && { backgroundColor: "#F8FAFC" },
        deleting && { opacity: 0.4 },
      ]}
    >
      <View style={styles.rowMain}>
        <Avatar item={item} icon={icon} />
        <View style={{ flex: 1 }}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={styles.rowSub} numberOfLines={1}>
            {[item.subtitle, dayLabel(item.date)].filter(Boolean).join("  ")}
          </Text>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={styles.rowAmount}>
            {money(item.amount)} <Text style={styles.rowCurrency}>{item.currency}</Text>
          </Text>
          <Text style={styles.rowHint}>
            {expanded ? "Ascunde" : item.kind === "receipt" ? `${item.items?.length || 0} produse` : "Detalii"}
          </Text>
        </View>
      </View>

      {expanded && (
        <>
          <View style={styles.itemsBox}>
            {item.kind === "receipt" && !hasItems && (
              <Text style={styles.itemName}>Nu s-au detectat produse pe acest bon.</Text>
            )}
            {hasItems &&
              item.items.map((it, i) => (
                <View key={it.id ?? i} style={styles.itemLine}>
                  <Text style={styles.itemName} numberOfLines={2}>
                    {it.quantity > 1 ? `${it.quantity} × ` : ""}
                    {it.productName}
                  </Text>
                  <Text style={styles.itemPrice}>{money(it.price)}</Text>
                </View>
              ))}
            {item.kind === "manual" && (
              <View style={styles.itemLine}>
                <Text style={styles.itemName}>Categorie</Text>
                <Text style={styles.itemPrice}>{item.subtitle}</Text>
              </View>
            )}
          </View>

          {canDelete && (
            <View style={styles.rowActions}>
              <Pressable
                style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.7 }]}
                onPress={onEdit}
                disabled={deleting}
              >
                <Text style={styles.editBtnText}>Modifică</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.7 }]}
                onPress={onDelete}
                disabled={deleting}
              >
                {deleting ? (
                  <ActivityIndicator color={C.danger} />
                ) : (
                  <Text style={styles.deleteBtnText}>Șterge</Text>
                )}
              </Pressable>
            </View>
          )}
        </>
      )}
    </Pressable>
  );
}

function Bubble({ m, onRetry }) {
  const mine = m.role === "user";
  return (
    <View style={[styles.bubbleRow, mine && styles.bubbleRowMine]}>
      <Pressable
        disabled={!m.failed}
        onPress={() => onRetry(m)}
        style={[
          styles.bubble,
          mine ? styles.bubbleMine : styles.bubbleAi,
          m.failed && styles.bubbleFailed,
        ]}
      >
        <Text selectable style={[styles.bubbleText, mine && styles.bubbleTextMine]}>
          {m.text}
        </Text>
        {m.failed && <Text style={styles.failedText}>Netrimis. Atinge pentru a reîncerca.</Text>}
      </Pressable>
    </View>
  );
}

/* ───────────────────────── app ───────────────────────── */

function MainApp({ user, onLogout }) {
  const USER_ID = user.id;
  const firstName = String(user.name || user.email || "").split(/[\s@]/)[0];
  const initial = firstName.charAt(0).toUpperCase() || "?";

  function confirmLogout() {
    Alert.alert("Deconectare", `Ești conectat ca ${user.email}.`, [
      { text: "Anulează", style: "cancel" },
      { text: "Deconectează-mă", style: "destructive", onPress: onLogout },
    ]);
  }

  const [tab, setTab] = useState("home");
  const [dashboard, setDashboard] = useState(null);
  const [categories, setCategories] = useState([]);
  const [dbCategories, setDbCategories] = useState([]);
  const [manualTx, setManualTx] = useState([]);
  const [allReceipts, setAllReceipts] = useState([]);
  const [messages, setMessages] = useState([]);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);

  const [loadFailed, setLoadFailed] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  const [toast, setToast] = useState(null);
  const [scanning, setScanning] = useState(false);
  const scanningRef = useRef(false);

  const [filter, setFilter] = useState("all");
  const [expandedKey, setExpandedKey] = useState(null);
  const [deletingKey, setDeletingKey] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");
  const [showAllCats, setShowAllCats] = useState(false);
  const [monthly, setMonthly] = useState([]);
  const [period, setPeriod] = useState(() => {
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth() + 1 };
  });
  const periodRef = useRef(period);
  const chartRef = useRef(null);
  const chartLen = useRef(0);
  const chartWidth = useRef(0);

  const [planTab, setPlanTab] = useState("budgets");
  const [budgetData, setBudgetData] = useState({ budgets: [], totalLimit: 0, totalSpent: 0 });
  const [budgetMonth, setBudgetMonth] = useState(() => {
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth() + 1 };
  });
  const budgetMonthRef = useRef(budgetMonth);
  const [goals, setGoals] = useState([]);
  const [budgetSheet, setBudgetSheet] = useState(null);
  const [goalSheet, setGoalSheet] = useState(null);
  const [adjustSheet, setAdjustSheet] = useState(null);
  const [planSaving, setPlanSaving] = useState(false);
  const [planError, setPlanError] = useState("");

  const [sheetOpen, setSheetOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState(null);
  const [savingManual, setSavingManual] = useState(false);

  const chatInputRef = useRef(null);
  const chatWrapRef = useRef(null);
  const kbPad = useRef(new Animated.Value(0)).current;
  const chatListRef = useRef(null);
  const titleInputRef = useRef(null);
  const [focusTick, setFocusTick] = useState(0);

  const showToast = useCallback((text, type = "ok") => {
    setToast({ id: Date.now() + Math.random(), text, type });
  }, []);
  const hideToast = useCallback((id) => {
    setToast((t) => (t && t.id === id ? null : t));
  }, []);

  /* keyboard: the chat input bar rises and falls together with the keyboard.
     Set to true only if, on Android, the system already resizes the window for you
     (you would see the bar jump too high). */
  useEffect(() => {
    if (Platform.OS === "android" && ANDROID_WINDOW_RESIZES) return undefined;

    const animateTo = (toValue, duration) =>
      Animated.timing(kbPad, {
        toValue,
        duration: duration ?? 220,
        easing: Easing.bezier(0.17, 0.59, 0.4, 0.77),
        useNativeDriver: false,
      }).start();

    const show = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      (e) => {
        const wrap = chatWrapRef.current;
        if (!wrap) return;
        wrap.measureInWindow((x, y, w, h) => {
          const overlap = Math.max(0, y + h - e.endCoordinates.screenY);
          animateTo(overlap, e.duration);
        });
      }
    );
    const hide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      (e) => animateTo(0, e?.duration)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    kbPad.setValue(0);
  }, [tab]);

  /* data */
  const loadAllData = useCallback(async () => {
    try {
      const [dashRes, catRes, dbCatRes, txRes, rcRes, monthRes] = await Promise.all([
        fetchWithTimeout(`${API_BASE}/analytics/dashboard/${USER_ID}`, {}, 15000),
        fetchWithTimeout(`${API_BASE}/analytics/by-category/${USER_ID}${periodQuery(periodRef.current)}`, {}, 15000),
        fetchWithTimeout(`${API_BASE}/categories/${USER_ID}`, {}, 15000),
        fetchWithTimeout(`${API_BASE}/manual-transactions/${USER_ID}`, {}, 15000),
        fetchWithTimeout(`${API_BASE}/receipts/user/${USER_ID}`, {}, 15000),
        fetchWithTimeout(`${API_BASE}/analytics/monthly/${USER_ID}?months=12`, {}, 15000),
      ]);
      if (!dashRes.ok) throw new Error("dashboard");
      setDashboard(await dashRes.json());
      if (catRes.ok) {
        const c = await catRes.json();
        setCategories(Array.isArray(c) ? c : []);
      }
      if (dbCatRes.ok) {
        const c = await dbCatRes.json();
        setDbCategories(Array.isArray(c) ? c : []);
      }
      if (txRes.ok) {
        const t = await txRes.json();
        setManualTx(Array.isArray(t) ? t : []);
      }
      if (rcRes.ok) {
        const rc = await rcRes.json();
        setAllReceipts(Array.isArray(rc) ? rc : []);
      }
      if (monthRes.ok) {
        const mo = await monthRes.json();
        setMonthly(Array.isArray(mo) ? mo : []);
      }
      loadBudgets(budgetMonthRef.current);
      loadGoals();
      setLoadFailed(false);
      return true;
    } catch (e) {
      setLoadFailed(true);
      return false;
    } finally {
      setInitialLoading(false);
    }
  }, []);

  const loadCategories = useCallback(async (p) => {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/analytics/by-category/${USER_ID}${periodQuery(p)}`, {}, 15000);
      if (res.ok) {
        const c = await res.json();
        setCategories(Array.isArray(c) ? c : []);
      }
    } catch {
      /* keep what we have */
    }
  }, []);

  function selectPeriod(p) {
    periodRef.current = p;
    setPeriod(p);
    setShowAllCats(false);
    loadCategories(p);
  }

  const loadBudgets = useCallback(async (ym) => {
    try {
      const res = await fetchWithTimeout(
        `${API_BASE}/budgets/${USER_ID}/status?year=${ym.y}&month=${ym.m}`,
        {},
        15000
      );
      if (!res.ok) return;
      const d = await res.json();
      setBudgetData({
        budgets: Array.isArray(d.budgets) ? d.budgets : [],
        totalLimit: d.totalLimit || 0,
        totalSpent: d.totalSpent || 0,
      });
    } catch {
      /* keep what we have */
    }
  }, []);

  const loadGoals = useCallback(async () => {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/savings-goals/${USER_ID}`, {}, 15000);
      if (!res.ok) return;
      const g = await res.json();
      setGoals(Array.isArray(g) ? g : []);
    } catch {
      /* keep what we have */
    }
  }, []);

  function selectBudgetMonth(ym) {
    budgetMonthRef.current = ym;
    setBudgetMonth(ym);
    loadBudgets(ym);
  }

  function shiftBudgetMonth(delta) {
    const d = new Date(budgetMonth.y, budgetMonth.m - 1 + delta, 1);
    selectBudgetMonth({ y: d.getFullYear(), m: d.getMonth() + 1 });
  }

  const loadChat = useCallback(async () => {
    try {
      const res = await fetchWithTimeout(`${API_BASE}/ai/chat/${USER_ID}`, {}, 15000);
      if (!res.ok) return;
      const hist = await res.json();
      if (!Array.isArray(hist)) return;
      setMessages(
        hist.flatMap((h, i) => [
          { id: `h${h.id ?? i}-u`, role: "user", text: h.prompt },
          { id: `h${h.id ?? i}-a`, role: "ai", text: h.aiResponse },
        ])
      );
    } catch {
      /* chat history is optional */
    }
  }, []);

  useEffect(() => {
    loadAllData();
    loadChat();

    const client = new Client({
      brokerURL: WS_BROKER_URL,
      reconnectDelay: 5000,
      forceBinaryWSFrames: true,
      appendMissingNULLonIncoming: true,
      onConnect: () => {
        setWsConnected(true);
        client.subscribe(`/topic/dashboard-update/${USER_ID}`, (msg) => {
          if (!scanningRef.current) {
            try {
              const data = JSON.parse(msg.body);
              showToast(`Bon nou: ${data.store || "Magazin"}`);
            } catch {
              showToast("Date actualizate");
            }
          }
          loadAllData();
        });
      },
      onWebSocketClose: () => setWsConnected(false),
      onStompError: () => setWsConnected(false),
    });
    client.activate();
    return () => {
      client.deactivate();
    };
  }, []);

  async function onRefresh() {
    setRefreshing(true);
    const ok = await loadAllData();
    await loadChat();
    setRefreshing(false);
    if (!ok) showToast("Nu m-am putut conecta la server.", "error");
  }

  /* chat */
  const openChat = useCallback(() => {
    setTab("chat");
    setFocusTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (tab !== "chat" || focusTick === 0) return undefined;
    const t = setTimeout(() => chatInputRef.current?.focus(), 250);
    return () => clearTimeout(t);
  }, [tab, focusTick]);

  async function sendMessage(textArg) {
    const text = (textArg ?? prompt).trim();
    if (!text || sending) return;
    const id = `tmp-${Date.now()}`;
    setMessages((p) => [...p, { id, role: "user", text }]);
    setPrompt("");
    setSending(true);
    try {
      const res = await fetchWithTimeout(`${API_BASE}/ai/chat/${USER_ID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Asistentul nu a putut răspunde.");
      const reply =
        data.response || data.reply || data.aiResponse || (typeof data === "string" ? data : "");
      setMessages((p) => [...p, { id: `ai-${Date.now()}`, role: "ai", text: reply || "(fără răspuns)" }]);
    } catch (e) {
      setMessages((p) => p.map((m) => (m.id === id ? { ...m, failed: true } : m)));
      showToast(
        e.name === "AbortError" ? "Asistentul a răspuns prea greu. Încearcă din nou." : e.message,
        "error"
      );
    } finally {
      setSending(false);
    }
  }

  function retryMessage(m) {
    setMessages((p) => p.filter((x) => x.id !== m.id));
    sendMessage(m.text);
  }

  /* manual transaction sheet */
  function openSheet() {
    if (selectedCategoryId === null && dbCategories.length > 0) {
      setSelectedCategoryId(dbCategories[0].id);
    }
    setSheetOpen(true);
  }

  function closeSheet() {
    Keyboard.dismiss();
    setSheetOpen(false);
  }

  const numericAmount = parseFloat(String(amount).replace(",", "."));
  const amountValid = !Number.isNaN(numericAmount) && numericAmount > 0;

  async function saveManual() {
    if (!amountValid || savingManual) return;
    const cat = dbCategories.find((c) => c.id === selectedCategoryId);
    setSavingManual(true);
    try {
      const res = await fetchWithTimeout(`${API_BASE}/manual-transactions/${USER_ID}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || cat?.name || "Cheltuială",
          amount: numericAmount,
          categoryId: selectedCategoryId,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Nu am putut salva cheltuiala.");
      }
      setTitle("");
      setAmount("");
      closeSheet();
      showToast(`Salvat: ${money(numericAmount)} RON`);
      loadAllData();
    } catch (e) {
      showToast(e.name === "AbortError" ? "Cererea a expirat. Încearcă din nou." : e.message, "error");
    } finally {
      setSavingManual(false);
    }
  }

  /* receipt scan */
  async function uploadReceiptAsset(asset) {
    setScanning(true);
    scanningRef.current = true;
    try {
      const fileResponse = await fetchWithTimeout(asset.uri, {}, 20000);
      const blob = await fileResponse.blob();
      const formData = new FormData();
      formData.append("file", blob, asset.fileName || "bon.jpg");
      const res = await fetchWithTimeout(`${API_BASE}/receipts/scan/${USER_ID}`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scanarea a eșuat.");
      showToast(`${data.storeName}: ${money(data.totalAmount)} ${data.currency || "RON"}`);
      await loadAllData();
    } catch (e) {
      showToast(
        e.name === "AbortError" ? "Scanarea a durat prea mult. Încearcă din nou." : e.message,
        "error"
      );
    } finally {
      setScanning(false);
      scanningRef.current = false;
    }
  }

  async function takePhoto() {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      showToast("Permite accesul la cameră din setările telefonului.", "error");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 });
    if (!result.canceled && result.assets?.[0]) uploadReceiptAsset(result.assets[0]);
  }

  async function pickFromGallery() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7 });
    if (!result.canceled && result.assets?.[0]) uploadReceiptAsset(result.assets[0]);
  }

  function chooseScanSource() {
    Alert.alert("Scanează bon", "De unde adaugi bonul?", [
      { text: "Fotografiază", onPress: takePhoto },
      { text: "Din galerie", onPress: pickFromGallery },
      { text: "Anulează", style: "cancel" },
    ]);
  }

  /* budgets and savings goals */
  function goTab(key) {
    if (key === "chat") {
      openChat();
      return;
    }
    if (key === "plans") selectBudgetMonth(currentPeriod);
    setTab(key);
  }

  function openBudgetNew() {
    const free = dbCategories.find((c) => !budgetData.budgets.some((b) => b.categoryId === c.id));
    setPlanError("");
    setBudgetSheet({
      mode: "new",
      id: null,
      categoryId: (free || dbCategories[0])?.id ?? null,
      categoryName: "",
      limit: "",
      recurringRow: true,
      scope: "recurring",
      y: budgetMonthRef.current.y,
      m: budgetMonthRef.current.m,
    });
  }

  function openBudgetEdit(b) {
    setPlanError("");
    setBudgetSheet({
      mode: "edit",
      id: b.id,
      categoryId: b.categoryId,
      categoryName: b.category,
      limit: String(b.limit),
      recurringRow: b.recurring,
      scope: b.recurring ? "recurring" : "month",
      y: b.recurring ? budgetMonthRef.current.y : b.year,
      m: b.recurring ? budgetMonthRef.current.m : b.month,
    });
  }

  function closeBudgetSheet() {
    Keyboard.dismiss();
    setBudgetSheet(null);
  }

  async function saveBudget() {
    const s = budgetSheet;
    if (!s || planSaving || s.categoryId == null || !(toNum(s.limit) > 0)) return;
    setPlanSaving(true);
    setPlanError("");
    try {
      const monthOnly = s.scope === "month";
      await apiJson(`${API_BASE}/budgets/${USER_ID}`, "POST", {
        categoryId: s.categoryId,
        limitAmount: toNum(s.limit),
        recurring: !monthOnly,
        ...(monthOnly ? { year: s.y, month: s.m } : {}),
      });
      closeBudgetSheet();
      showToast("Buget salvat");
      loadBudgets(budgetMonthRef.current);
    } catch (e) {
      setPlanError(e.name === "AbortError" ? "Serverul nu răspunde. Încearcă din nou." : e.message);
    } finally {
      setPlanSaving(false);
    }
  }

  function confirmDeleteBudget() {
    const s = budgetSheet;
    if (!s || s.id == null) return;
    const monthName = MONTH_NAMES[s.m - 1].toLowerCase();
    Alert.alert(
      "Ștergi bugetul?",
      s.scope === "recurring"
        ? `Bugetul pentru ${s.categoryName} se șterge din toate lunile.`
        : `Bugetul pentru ${s.categoryName} se șterge doar pentru ${monthName} ${s.y}.`,
      [
        { text: "Anulează", style: "cancel" },
        {
          text: "Șterge",
          style: "destructive",
          onPress: async () => {
            try {
              await apiJson(`${API_BASE}/budgets/${USER_ID}/${s.id}`, "DELETE");
              closeBudgetSheet();
              showToast("Buget șters");
              loadBudgets(budgetMonthRef.current);
            } catch (e) {
              setPlanError(e.message);
            }
          },
        },
      ]
    );
  }

  function openGoalNew() {
    setPlanError("");
    setGoalSheet({ mode: "new", id: null, title: "", target: "", current: "", hasDeadline: false, d: "", m: "", y: "" });
  }

  function openGoalEdit(g) {
    setPlanError("");
    let parts = { d: "", m: "", y: "" };
    if (g.deadline) {
      const [yy, mm, dd] = String(g.deadline).split("-");
      parts = { d: String(parseInt(dd, 10)), m: String(parseInt(mm, 10)), y: yy };
    }
    setGoalSheet({
      mode: "edit",
      id: g.id,
      title: g.title || "",
      target: String(g.targetAmount),
      current: "",
      hasDeadline: !!g.deadline,
      ...parts,
    });
  }

  function closeGoalSheet() {
    Keyboard.dismiss();
    setGoalSheet(null);
  }

  async function saveGoal() {
    const s = goalSheet;
    if (!s || planSaving) return;
    setPlanSaving(true);
    setPlanError("");
    try {
      let deadline = null;
      if (s.hasDeadline) {
        const dt = partsToDate({ d: s.d, m: s.m, y: s.y, hh: "0", mi: "0" });
        if (!dt) throw new Error("Data termenului nu este validă.");
        deadline = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
      }
      const body = { title: s.title.trim(), targetAmount: toNum(s.target), deadline };
      if (s.mode === "new" && s.current.trim() !== "") body.currentAmount = toNum(s.current);
      await apiJson(
        s.mode === "new" ? `${API_BASE}/savings-goals/${USER_ID}` : `${API_BASE}/savings-goals/${USER_ID}/${s.id}`,
        s.mode === "new" ? "POST" : "PUT",
        body
      );
      closeGoalSheet();
      showToast(s.mode === "new" ? "Obiectiv creat" : "Obiectiv actualizat");
      loadGoals();
    } catch (e) {
      setPlanError(e.name === "AbortError" ? "Serverul nu răspunde. Încearcă din nou." : e.message);
    } finally {
      setPlanSaving(false);
    }
  }

  function confirmDeleteGoal() {
    const s = goalSheet;
    if (!s || s.id == null) return;
    Alert.alert("Ștergi obiectivul?", `„${s.title}” și banii strânși în el dispar din aplicație.`, [
      { text: "Anulează", style: "cancel" },
      {
        text: "Șterge",
        style: "destructive",
        onPress: async () => {
          try {
            await apiJson(`${API_BASE}/savings-goals/${USER_ID}/${s.id}`, "DELETE");
            closeGoalSheet();
            showToast("Obiectiv șters");
            loadGoals();
          } catch (e) {
            setPlanError(e.message);
          }
        },
      },
    ]);
  }

  function openAdjust(goal, mode) {
    setPlanError("");
    setAdjustSheet({ goal, mode, amount: "" });
  }

  async function saveAdjust() {
    const s = adjustSheet;
    if (!s || planSaving) return;
    const amount = toNum(s.amount);
    if (!(amount > 0)) return;
    setPlanSaving(true);
    setPlanError("");
    try {
      const updated = await apiJson(`${API_BASE}/savings-goals/${USER_ID}/${s.goal.id}/adjust`, "POST", {
        amount: s.mode === "add" ? amount : -amount,
      });
      Keyboard.dismiss();
      setAdjustSheet(null);
      if (updated.reached && !s.goal.reached) showToast(`Obiectiv atins: ${s.goal.title}!`);
      else showToast(s.mode === "add" ? `Adăugat ${moneyShort(amount)} RON` : `Retras ${moneyShort(amount)} RON`);
      loadGoals();
    } catch (e) {
      setPlanError(e.name === "AbortError" ? "Serverul nu răspunde. Încearcă din nou." : e.message);
    } finally {
      setPlanSaving(false);
    }
  }

  /* edit a receipt or a manual transaction */
  function openEdit(item) {
    if (item.id === undefined || item.id === null) return;
    setEditError("");
    setEditDraft(draftFromItem(item));
  }

  function closeEdit() {
    Keyboard.dismiss();
    setEditDraft(null);
  }

  async function saveEdit() {
    const d = editDraft;
    if (!d || !draftValid(d) || savingEdit) return;
    setSavingEdit(true);
    setEditError("");
    try {
      const isReceipt = d.kind === "receipt";
      const url = isReceipt
        ? `${API_BASE}/receipts/${USER_ID}/${d.id}`
        : `${API_BASE}/manual-transactions/${USER_ID}/${d.id}`;
      const body = isReceipt
        ? {
            storeName: d.storeName.trim(),
            city: d.city.trim(),
            country: d.country.trim(),
            date: toIso(partsToDate(d.date)),
            totalAmount: toNum(d.total),
            items: d.items.map((it) => ({
              id: it.id,
              productName: it.productName.trim(),
              price: toNum(it.price),
              quantity: parseInt(it.quantity, 10),
              categoryId: it.categoryId,
            })),
          }
        : { title: d.title.trim(), amount: toNum(d.amount), categoryId: d.categoryId, date: toIso(partsToDate(d.date)) };

      const res = await fetchWithTimeout(
        url,
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
        15000
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Nu am putut salva modificările.");
      }
      Keyboard.dismiss();
      setEditDraft(null);
      setExpandedKey(null);
      showToast(isReceipt ? "Bon actualizat" : "Cheltuială actualizată");
      loadAllData();
    } catch (e) {
      setEditError(e.name === "AbortError" ? "Serverul nu răspunde. Încearcă din nou." : e.message);
    } finally {
      setSavingEdit(false);
    }
  }

  /* delete a receipt or a manual transaction */
  function confirmDelete(item) {
    Alert.alert(
      item.kind === "receipt" ? "Ștergi bonul?" : "Ștergi cheltuiala?",
      `${item.title}: ${money(item.amount)} ${item.currency}\nAcțiunea nu poate fi anulată.`,
      [
        { text: "Anulează", style: "cancel" },
        { text: "Șterge", style: "destructive", onPress: () => deleteItem(item) },
      ]
    );
  }

  async function deleteItem(item) {
    if (item.id === undefined || item.id === null) return;
    setDeletingKey(item.key);
    try {
      const path =
        item.kind === "receipt"
          ? `receipts/${USER_ID}/${item.id}`
          : `manual-transactions/${USER_ID}/${item.id}`;
      const res = await fetchWithTimeout(`${API_BASE}/${path}`, { method: "DELETE" }, 15000);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Nu am putut șterge. Încearcă din nou.");
      }
      if (item.kind === "receipt") {
        setAllReceipts((p) => p.filter((r) => r.id !== item.id));
        setDashboard((d) =>
          d
            ? {
                ...d,
                receiptsCount: Math.max(0, (d.receiptsCount || 1) - 1),
                recentReceipts: (d.recentReceipts || []).filter((r) => r.id !== item.id),
              }
            : d
        );
      } else {
        setManualTx((p) => p.filter((t) => t.id !== item.id));
      }
      setExpandedKey(null);
      showToast(item.kind === "receipt" ? "Bon șters" : "Cheltuială ștearsă");
      loadAllData(); // refresh totals and categories
    } catch (e) {
      showToast(e.name === "AbortError" ? "Serverul nu răspunde. Încearcă din nou." : e.message, "error");
    } finally {
      setDeletingKey(null);
    }
  }

  /* derived */
  const recentReceipts =
    allReceipts.length > 0
      ? allReceipts
      : Array.isArray(dashboard?.recentReceipts)
      ? dashboard.recentReceipts
      : [];

  const iconByCategory = useMemo(() => {
    const map = {};
    dbCategories.forEach((c) => {
      if (c.icon) map[String(c.name).toLowerCase()] = c.icon;
    });
    return map;
  }, [dbCategories]);

  const feed = useMemo(() => {
    const receipts = recentReceipts.map((r, i) => ({
      key: `r-${r.id ?? i}`,
      id: r.id,
      raw: r,
      kind: "receipt",
      title: r.storeName || "Bon",
      subtitle: [r.city, r.country].filter(Boolean).join(", "),
      amount: r.totalAmount,
      currency: r.currency || "RON",
      date: toDate(r.date),
      items: Array.isArray(r.items) ? r.items : [],
    }));
    const manual = manualTx.map((t, i) => ({
      key: `m-${t.id ?? i}`,
      id: t.id,
      raw: t,
      kind: "manual",
      title: t.title || "Tranzacție",
      subtitle: t.category?.name || "Fără categorie",
      categoryName: t.category?.name,
      amount: t.amount,
      currency: "RON",
      date: toDate(t.date || t.createdAt),
    }));
    return [...receipts, ...manual].sort(
      (a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0)
    );
  }, [recentReceipts, manualTx]);

  const filteredFeed = useMemo(
    () =>
      feed.filter((f) =>
        filter === "all" ? true : filter === "receipts" ? f.kind === "receipt" : f.kind === "manual"
      ),
    [feed, filter]
  );

  const activityRows = useMemo(() => {
    const keyOf = (f) => (f.date ? `${f.date.getFullYear()}-${f.date.getMonth()}` : "none");
    const totals = {};
    filteredFeed.forEach((f) => {
      totals[keyOf(f)] = (totals[keyOf(f)] || 0) + (Number(f.amount) || 0);
    });
    const rows = [];
    let last = null;
    filteredFeed.forEach((f) => {
      const k = keyOf(f);
      if (k !== last) {
        rows.push({
          key: `h-${k}`,
          kind: "header",
          label: f.date ? `${MONTH_NAMES[f.date.getMonth()]} ${f.date.getFullYear()}` : "Fără dată",
          total: totals[k],
        });
        last = k;
      }
      rows.push(f);
    });
    return rows;
  }, [filteredFeed]);

  const sortedCats = useMemo(
    () => [...categories].sort((a, b) => Number(b.total) - Number(a.total)),
    [categories]
  );
  const maxCat = sortedCats.length ? Math.max(...sortedCats.map((c) => Number(c.total) || 0), 1) : 1;
  const visibleCats = showAllCats ? sortedCats : sortedCats.slice(0, 5);

  const currentPeriod = useMemo(() => {
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth() + 1 };
  }, []);
  function scrollChartToCurrent(animated) {
    const idx = monthly.findIndex((m) => m.year === currentPeriod.y && m.month === currentPeriod.m);
    if (idx < 0) {
      chartRef.current?.scrollToEnd({ animated });
      return;
    }
    const colW = MONTH_COL_W + 4;
    const contentW = monthly.length * colW;
    const wanted = idx * colW - (chartWidth.current / 2 - MONTH_COL_W / 2);
    const x = Math.min(Math.max(0, wanted), Math.max(0, contentW - chartWidth.current));
    chartRef.current?.scrollTo({ x, animated });
  }

  const years = useMemo(() => [...new Set(monthly.map((m) => m.year))], [monthly]);
  const maxMonth = monthly.length ? Math.max(...monthly.map((m) => Number(m.total) || 0), 1) : 1;
  const selectedMonthEntry =
    period === "all" ? null : monthly.find((mo) => mo.year === period.y && mo.month === period.m);
  const periodTotal = period === "all" ? dashboard?.totalSpent ?? 0 : selectedMonthEntry?.total ?? 0;
  const periodLabel = period === "all" ? "Toate lunile" : `${MONTH_NAMES[period.m - 1]} ${period.y}`;

  /* ───────────── screens ───────────── */

  function renderHome() {
    return (
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.brand} />}
      >
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.h1} numberOfLines={1}>
              Bună, {firstName}
            </Text>
            <View style={styles.liveRow}>
              <View style={[styles.liveDot, { backgroundColor: wsConnected ? "#16A34A" : "#CBD5E1" }]} />
              <Text style={styles.liveText}>{wsConnected ? "Actualizare live" : "Offline"}</Text>
            </View>
          </View>
          <Pressable style={styles.avatarBtn} onPress={confirmLogout} hitSlop={8}>
            <Text style={styles.avatarBtnText}>{initial}</Text>
          </Pressable>
        </View>

        {loadFailed && !dashboard ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Nu mă pot conecta la server</Text>
            <Text style={styles.muted}>
              Verifică dacă backend-ul rulează și dacă telefonul e în aceeași rețea Wi-Fi.
            </Text>
            <Pressable style={styles.btnPrimary} onPress={onRefresh}>
              <Text style={styles.btnPrimaryText}>Reîncearcă</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.hero}>
            <Text style={styles.heroLabel}>Total cheltuit</Text>
            {initialLoading ? (
              <ActivityIndicator color="#fff" style={{ alignSelf: "flex-start", marginTop: 12 }} />
            ) : (
              <Text style={styles.heroValue}>
                {money(dashboard?.totalSpent ?? 0)} <Text style={styles.heroCurrency}>RON</Text>
              </Text>
            )}
            <View style={styles.heroStats}>
              <View>
                <Text style={styles.heroStatValue}>{dashboard?.receiptsCount ?? 0}</Text>
                <Text style={styles.heroStatLabel}>bonuri scanate</Text>
              </View>
              <View>
                <Text style={styles.heroStatValue}>{manualTx.length}</Text>
                <Text style={styles.heroStatLabel}>adăugate manual</Text>
              </View>
            </View>
          </View>
        )}

        <View style={styles.actions}>
          <Pressable style={[styles.btnPrimary, { flex: 1 }]} onPress={chooseScanSource} disabled={scanning}>
            <Text style={styles.btnPrimaryText}>Scanează bon</Text>
          </Pressable>
          <Pressable style={[styles.btnSecondary, { flex: 1 }]} onPress={openSheet}>
            <Text style={styles.btnSecondaryText}>Adaugă manual</Text>
          </Pressable>
        </View>

        <Pressable style={styles.askBar} onPress={openChat}>
          <Text style={styles.askText}>Întreabă asistentul despre cheltuielile tale</Text>
          <View style={styles.askArrow}>
            <Text style={styles.askArrowText}>›</Text>
          </View>
        </Pressable>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Cheltuieli pe luni</Text>
            <Pressable
              hitSlop={10}
              onPress={() => {
                if (period === "all") {
                  selectPeriod(currentPeriod);
                  scrollChartToCurrent(true);
                } else {
                  selectPeriod("all");
                }
              }}
            >
              <Text style={styles.link}>{period === "all" ? "Pe lună" : "Toate lunile"}</Text>
            </Pressable>
          </View>

          {monthly.length > 0 && (
            <>
              {years.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipsRow}
                >
                  {years.map((y) => {
                    const active = period !== "all" && period.y === y;
                    return (
                      <Pressable
                        key={y}
                        style={[styles.chip, active && styles.chipActive]}
                        onPress={() => {
                          const idx = monthly.findIndex((m) => m.year === y);
                          chartRef.current?.scrollTo({ x: Math.max(0, idx * (MONTH_COL_W + 4) - 8), animated: true });
                        }}
                      >
                        <Text style={[styles.chipText, active && styles.chipTextActive]}>{y}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              <ScrollView
                ref={chartRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.monthChartScroll}
                onLayout={(e) => {
                  chartWidth.current = e.nativeEvent.layout.width;
                }}
                onContentSizeChange={() => {
                  if (chartLen.current !== monthly.length) {
                    chartLen.current = monthly.length;
                    scrollChartToCurrent(false);
                  }
                }}
              >
                {monthly.map((mo, idx) => {
                  const selected = period !== "all" && period.y === mo.year && period.m === mo.month;
                  const total = Number(mo.total) || 0;
                  const h = Math.max((total / maxMonth) * 84, total > 0 ? 6 : 3);
                  const yearStart = idx === 0 || mo.month === 1;
                  const future =
                    mo.year > currentPeriod.y || (mo.year === currentPeriod.y && mo.month > currentPeriod.m);
                  return (
                    <Pressable
                      key={`${mo.year}-${mo.month}`}
                      style={[styles.monthCol, yearStart && idx !== 0 && styles.monthColYearStart]}
                      onPress={() => selectPeriod({ y: mo.year, m: mo.month })}
                    >
                      <View style={styles.monthBarArea}>
                        <View style={[styles.monthBar, { height: h }, future && styles.monthBarFuture, selected && styles.monthBarOn]} />
                      </View>
                      <Text style={[styles.monthLabel, selected && styles.monthLabelOn]}>
                        {MONTHS[mo.month - 1]}
                      </Text>
                      <Text style={styles.monthYear}>{yearStart ? mo.year : " "}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
              {monthly.length > 7 && (
                <Text style={styles.chartHint}>Glisează stânga ca să vezi lunile și anii anteriori</Text>
              )}
            </>
          )}

          <View style={styles.periodSummary}>
            <Text style={styles.periodTitle}>{periodLabel}</Text>
            <Text style={styles.periodTotal}>{money(periodTotal)} RON</Text>
          </View>

          {visibleCats.length === 0 ? (
            <Text style={styles.muted}>
              Nicio cheltuială în {period === "all" ? "istoric" : "această lună"}. Alege altă lună din grafic.
            </Text>
          ) : (
            visibleCats.map((c, i) => {
              const color = colorFor(c.category);
              const icon = iconByCategory[String(c.category).toLowerCase()];
              const pct = Math.max(((Number(c.total) || 0) / maxCat) * 100, 3);
              return (
                <View key={`${c.category}-${i}`} style={styles.catRow}>
                  <View style={styles.catTop}>
                    <Text style={styles.catName} numberOfLines={1}>
                      {icon ? `${icon} ` : ""}
                      {c.category || "Fără categorie"}
                    </Text>
                    <Text style={styles.catAmount}>{money(c.total)} RON</Text>
                  </View>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: color }]} />
                  </View>
                </View>
              );
            })
          )}
          {sortedCats.length > 5 && (
            <Pressable hitSlop={10} onPress={() => setShowAllCats((p) => !p)}>
              <Text style={[styles.link, { textAlign: "center" }]}>
                {showAllCats ? "Mai puțin" : `Toate categoriile (${sortedCats.length})`}
              </Text>
            </Pressable>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Bugete, {MONTH_NAMES[budgetMonth.m - 1].toLowerCase()}</Text>
            <Pressable hitSlop={10} onPress={() => goTab("plans")}>
              <Text style={styles.link}>{budgetData.budgets.length > 0 ? "Vezi tot" : "Setează"}</Text>
            </Pressable>
          </View>
          {budgetData.budgets.length === 0 ? (
            <>
              <Text style={styles.muted}>
                Pune o limită lunară pe categorii și vezi cât mai poți cheltui.
              </Text>
              <Pressable
                style={styles.btnSecondary}
                onPress={() => {
                  goTab("plans");
                  openBudgetNew();
                }}
              >
                <Text style={styles.btnSecondaryText}>Creează un buget</Text>
              </Pressable>
            </>
          ) : (
            budgetData.budgets.slice(0, 3).map((b) => (
              <View key={b.id} style={{ gap: 6 }}>
                <View style={styles.budgetTop}>
                  <Text style={styles.catName} numberOfLines={1}>
                    {b.icon ? `${b.icon} ` : ""}
                    {b.category}
                  </Text>
                  <Text style={[styles.catAmount, b.percent > 100 && { color: C.danger }]}>
                    {moneyShort(b.spent)} / {moneyShort(b.limit)}
                  </Text>
                </View>
                <Progress pct={b.percent} color={budgetColor(b.percent)} />
              </View>
            ))
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Ultimele tranzacții</Text>
            {feed.length > 3 && (
              <Pressable hitSlop={10} onPress={() => setTab("activity")}>
                <Text style={styles.link}>Vezi tot</Text>
              </Pressable>
            )}
          </View>
          {feed.length === 0 ? (
            <Text style={styles.muted}>Nicio tranzacție încă.</Text>
          ) : (
            feed.slice(0, 3).map((item) => (
              <ActivityRow
                key={item.key}
                item={item}
                icon={iconByCategory[String(item.categoryName || "").toLowerCase()]}
                expanded={expandedKey === item.key}
                onToggle={() => setExpandedKey((k) => (k === item.key ? null : item.key))}
                onDelete={() => confirmDelete(item)}
                deleting={deletingKey === item.key}
                onEdit={() => openEdit(item)}
              />
            ))
          )}
        </View>
      </ScrollView>
    );
  }

  function renderActivity() {
    return (
      <FlatList
        data={activityRows}
        keyExtractor={(i) => i.key}
        extraData={expandedKey}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.brand} />}
        ListHeaderComponent={
          <View style={{ gap: 14, marginBottom: 6 }}>
            <View style={styles.header}>
              <Text style={styles.h1}>Activitate</Text>
              <Pressable style={styles.plusBtn} onPress={openSheet} hitSlop={8}>
                <Text style={styles.plusText}>+</Text>
              </Pressable>
            </View>
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "Toate" },
                { value: "receipts", label: "Bonuri" },
                { value: "manual", label: "Manuale" },
              ]}
            />
          </View>
        }
        ListEmptyComponent={
          <View style={[styles.card, { marginTop: 8 }]}>
            <Text style={styles.cardTitle}>Nimic aici încă</Text>
            <Text style={styles.muted}>
              {filter === "receipts"
                ? "Scanează primul bon din ecranul Acasă."
                : "Apasă + ca să adaugi prima cheltuială."}
            </Text>
          </View>
        }
        renderItem={({ item }) =>
          item.kind === "header" ? (
            <View style={styles.monthHeader}>
              <Text style={styles.monthHeaderText}>{item.label}</Text>
              <Text style={styles.monthHeaderTotal}>{money(item.total)} RON</Text>
            </View>
          ) : (
          <View style={styles.listCard}>
            <ActivityRow
              item={item}
              icon={iconByCategory[String(item.categoryName || "").toLowerCase()]}
              expanded={expandedKey === item.key}
              onToggle={() => setExpandedKey((k) => (k === item.key ? null : item.key))}
                onDelete={() => confirmDelete(item)}
                deleting={deletingKey === item.key}
                onEdit={() => openEdit(item)}
            />
          </View>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
      />
    );
  }

  function renderBudgets() {
    const monthName = MONTH_NAMES[budgetMonth.m - 1];
    const { budgets, totalLimit, totalSpent } = budgetData;
    const totalPct = totalLimit > 0 ? Math.round((totalSpent / totalLimit) * 100) : 0;
    return (
      <>
        <View style={styles.monthSwitch}>
          <Pressable style={styles.monthSwitchBtn} onPress={() => shiftBudgetMonth(-1)} hitSlop={8}>
            <Text style={styles.monthSwitchArrow}>‹</Text>
          </Pressable>
          <Text style={styles.monthSwitchText}>
            {monthName} {budgetMonth.y}
          </Text>
          <Pressable style={styles.monthSwitchBtn} onPress={() => shiftBudgetMonth(1)} hitSlop={8}>
            <Text style={styles.monthSwitchArrow}>›</Text>
          </Pressable>
        </View>

        {budgets.length > 0 && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Total bugete</Text>
              <Text style={[styles.budgetAmounts, { color: budgetColor(totalPct) }]}>{totalPct}%</Text>
            </View>
            <Progress pct={totalPct} color={budgetColor(totalPct)} />
            <Text style={styles.muted}>
              Ai cheltuit {moneyShort(totalSpent)} din {moneyShort(totalLimit)} RON în categoriile cu buget.
            </Text>
          </View>
        )}

        {budgets.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Niciun buget în {monthName.toLowerCase()}</Text>
            <Text style={styles.muted}>
              Alege o categorie și o limită, de exemplu 500 RON pe lună la Alimente. Te anunț cât mai poți
              cheltui și când te apropii de limită.
            </Text>
          </View>
        ) : (
          budgets.map((b) => {
            const color = budgetColor(b.percent);
            return (
              <Pressable key={b.id} style={styles.budgetCard} onPress={() => openBudgetEdit(b)}>
                <View style={styles.budgetTop}>
                  <Text style={styles.budgetName} numberOfLines={1}>
                    {b.icon ? `${b.icon} ` : ""}
                    {b.category}
                  </Text>
                  <Text style={styles.budgetAmounts}>
                    {moneyShort(b.spent)} / {moneyShort(b.limit)} RON
                  </Text>
                </View>
                <Progress pct={b.percent} color={color} />
                <View style={styles.budgetBottom}>
                  <Text style={[styles.budgetMsg, b.remaining < 0 && { color: C.danger, fontWeight: "600" }]}>
                    {b.remaining >= 0
                      ? `Mai poți cheltui ${moneyShort(b.remaining)} RON`
                      : `Ai depășit cu ${moneyShort(Math.abs(b.remaining))} RON`}
                  </Text>
                  <Text style={styles.badge}>{b.recurring ? "În fiecare lună" : "Doar luna asta"}</Text>
                </View>
              </Pressable>
            );
          })
        )}

        <Pressable style={styles.btnPrimary} onPress={openBudgetNew}>
          <Text style={styles.btnPrimaryText}>+ Buget nou</Text>
        </Pressable>
      </>
    );
  }

  function renderGoals() {
    const totalSaved = goals.reduce((s, g) => s + (Number(g.currentAmount) || 0), 0);
    const totalTarget = goals.reduce((s, g) => s + (Number(g.targetAmount) || 0), 0);
    const totalPct = totalTarget > 0 ? Math.min(100, Math.round((totalSaved / totalTarget) * 100)) : 0;
    return (
      <>
        {goals.length > 0 && (
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>Total strâns</Text>
              <Text style={styles.budgetAmounts}>
                {moneyShort(totalSaved)} / {moneyShort(totalTarget)} RON
              </Text>
            </View>
            <Progress pct={totalPct} color={C.brand} />
          </View>
        )}

        {goals.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Niciun obiectiv încă</Text>
            <Text style={styles.muted}>
              Pune-ți un țel, de exemplu 5.000 RON pentru vacanță, și adaugă bani în el pe parcurs. Dacă îi
              pui un termen, îți calculez cât ai de strâns pe lună.
            </Text>
          </View>
        ) : (
          goals.map((g) => (
            <View key={g.id} style={styles.goalCard}>
              <Pressable onPress={() => openGoalEdit(g)} style={{ gap: 10 }}>
                <View style={styles.budgetTop}>
                  <Text style={styles.goalTitle} numberOfLines={1}>
                    {g.title}
                  </Text>
                  <Text style={[styles.goalPct, g.reached && { color: "#15803D" }]}>{g.percent}%</Text>
                </View>
                <Progress pct={g.percent} color={g.reached ? "#16A34A" : C.brand} />
                <Text style={styles.budgetAmounts}>
                  {moneyShort(g.currentAmount)} / {moneyShort(g.targetAmount)} RON
                </Text>
                {g.reached ? (
                  <Text style={[styles.goalInfo, { color: "#15803D", fontWeight: "600" }]}>Obiectiv atins!</Text>
                ) : (
                  <Text style={styles.goalInfo}>Mai ai de strâns {moneyShort(g.remaining)} RON</Text>
                )}
                {g.deadline && (
                  <Text style={[styles.goalInfo, g.overdue && { color: C.danger }]}>
                    {g.overdue
                      ? `Termenul (${fmtDate(g.deadline)}) a trecut`
                      : `Termen: ${fmtDate(g.deadline)}${g.daysLeft > 0 ? `, încă ${g.daysLeft} zile` : ""}`}
                  </Text>
                )}
                {g.perMonthNeeded != null && (
                  <Text style={[styles.goalInfo, { color: C.brand, fontWeight: "600" }]}>
                    Ca să ajungi la timp: ≈ {moneyShort(g.perMonthNeeded)} RON pe lună
                  </Text>
                )}
              </Pressable>
              <View style={styles.goalBtns}>
                <Pressable style={[styles.editBtn, { minHeight: 46 }]} onPress={() => openAdjust(g, "add")}>
                  <Text style={styles.editBtnText}>+ Adaugă</Text>
                </Pressable>
                <Pressable
                  style={[styles.btnSecondary, { flex: 1, minHeight: 46 }]}
                  onPress={() => openAdjust(g, "withdraw")}
                  disabled={!(Number(g.currentAmount) > 0)}
                >
                  <Text style={[styles.btnSecondaryText, !(Number(g.currentAmount) > 0) && { opacity: 0.4 }]}>
                    Retrage
                  </Text>
                </Pressable>
              </View>
            </View>
          ))
        )}

        <Pressable style={styles.btnPrimary} onPress={openGoalNew}>
          <Text style={styles.btnPrimaryText}>+ Obiectiv nou</Text>
        </Pressable>
      </>
    );
  }

  function renderPlans() {
    return (
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.brand} />}
      >
        <View style={styles.header}>
          <Text style={styles.h1}>Planuri</Text>
        </View>
        <Segmented
          value={planTab}
          onChange={setPlanTab}
          options={[
            { value: "budgets", label: "Bugete" },
            { value: "goals", label: "Obiective" },
          ]}
        />
        {planTab === "budgets" ? renderBudgets() : renderGoals()}
      </ScrollView>
    );
  }

  function renderChat() {
    const canSend = prompt.trim().length > 0 && !sending;
    return (
      <View ref={chatWrapRef} collapsable={false} style={{ flex: 1 }}>
        <Animated.View style={{ flex: 1, paddingBottom: kbPad }}>
        <View style={[styles.header, { paddingHorizontal: 16, paddingTop: 8 }]}>
          <Text style={styles.h1}>Asistent</Text>
        </View>

        <FlatList
          ref={chatListRef}
          data={messages}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <Bubble m={item} onRetry={retryMessage} />}
          contentContainerStyle={styles.chatContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onContentSizeChange={() => chatListRef.current?.scrollToEnd({ animated: true })}
          onLayout={() => chatListRef.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={
            <View style={styles.chatEmpty}>
              <Text style={styles.cardTitle}>Cu ce te pot ajuta?</Text>
              <Text style={styles.muted}>
                Mă uit la bonurile și cheltuielile tale. Alege o întrebare sau scrie-o pe a ta.
              </Text>
              <View style={styles.suggestions}>
                {SUGGESTIONS.map((s) => (
                  <Pressable key={s} style={styles.suggestion} onPress={() => sendMessage(s)}>
                    <Text style={styles.suggestionText}>{s}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          }
          ListFooterComponent={sending ? <TypingDots /> : null}
        />

        <View style={styles.inputBar}>
          <TextInput
            ref={chatInputRef}
            style={styles.chatInput}
            placeholder="Scrie o întrebare"
            placeholderTextColor="#94A3B8"
            value={prompt}
            onChangeText={setPrompt}
            multiline
            maxLength={1000}
          />
          <Pressable
            style={[styles.sendBtn, !canSend && styles.sendBtnOff]}
            onPress={() => sendMessage()}
            disabled={!canSend}
          >
            <Text style={styles.sendText}>↑</Text>
          </Pressable>
        </View>
        </Animated.View>
      </View>
    );
  }

  /* ───────────── layout ───────────── */

  const tabs = [
    { key: "home", label: "Acasă" },
    { key: "activity", label: "Activitate" },
    { key: "plans", label: "Planuri" },
    { key: "chat", label: "Asistent" },
  ];

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor={C.bg} />

      <View style={{ flex: 1 }}>
        {tab === "home" && renderHome()}
        {tab === "activity" && renderActivity()}
        {tab === "plans" && renderPlans()}
        {tab === "chat" && renderChat()}
      </View>

      {(
        <View style={styles.tabBar}>
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <Pressable
                key={t.key}
                style={styles.tabItem}
                onPress={() => goTab(t.key)}
              >
                <View style={[styles.tabIndicator, active && styles.tabIndicatorOn]} />
                <Text style={[styles.tabLabel, active && styles.tabLabelOn]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <Toast toast={toast} onHide={hideToast} />

      {scanning && (
        <View style={styles.overlay}>
          <View style={styles.overlayCard}>
            <ActivityIndicator color={C.brand} />
            <Text style={styles.overlayText}>Citesc bonul...</Text>
          </View>
        </View>
      )}

      <EditSheet
        draft={editDraft}
        setDraft={(fn) => {
          setEditError("");
          setEditDraft(fn);
        }}
        categories={dbCategories}
        onClose={closeEdit}
        onSave={saveEdit}
        saving={savingEdit}
        error={editError}
      />

      <BudgetSheet
        sheet={budgetSheet}
        setSheet={(fn) => {
          setPlanError("");
          setBudgetSheet(fn);
        }}
        categories={dbCategories}
        onSave={saveBudget}
        onDelete={confirmDeleteBudget}
        saving={planSaving}
        error={planError}
        onClose={closeBudgetSheet}
      />
      <GoalSheet
        sheet={goalSheet}
        setSheet={(fn) => {
          setPlanError("");
          setGoalSheet(fn);
        }}
        onSave={saveGoal}
        onDelete={confirmDeleteGoal}
        saving={planSaving}
        error={planError}
        onClose={closeGoalSheet}
      />
      <AdjustSheet
        sheet={adjustSheet}
        setSheet={(fn) => {
          setPlanError("");
          setAdjustSheet(fn);
        }}
        onSave={saveAdjust}
        saving={planSaving}
        error={planError}
        onClose={() => {
          Keyboard.dismiss();
          setAdjustSheet(null);
        }}
      />

      <Modal visible={sheetOpen} transparent animationType="slide" onRequestClose={closeSheet}>
        <KeyboardAvoidingView
          style={styles.sheetWrap}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={closeSheet} />
          <View style={styles.sheet}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>Cheltuială nouă</Text>

            <View style={styles.amountRow}>
              <TextInput
                style={styles.amountInput}
                placeholder="0"
                placeholderTextColor="#CBD5E1"
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={setAmount}
                autoFocus
                returnKeyType="next"
                onSubmitEditing={() => titleInputRef.current?.focus()}
              />
              <Text style={styles.amountCurrency}>RON</Text>
            </View>

            <TextInput
              ref={titleInputRef}
              style={styles.input}
              placeholder="Ce ai cumpărat? (opțional)"
              placeholderTextColor="#94A3B8"
              value={title}
              onChangeText={setTitle}
              returnKeyType="done"
              onSubmitEditing={saveManual}
            />

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.chipsRow}
            >
              {dbCategories.map((cat) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <Pressable
                    key={cat.id}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setSelectedCategoryId(cat.id)}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {cat.icon ? `${cat.icon} ` : ""}
                      {cat.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              style={[styles.btnPrimary, (!amountValid || savingManual) && styles.btnDisabled]}
              onPress={saveManual}
              disabled={!amountValid || savingManual}
            >
              {savingManual ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.btnPrimaryText}>Salvează cheltuiala</Text>
              )}
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

/* ───────────────────────── styles ───────────────────────── */



/* ───────────────────────── edit receipt / expense ───────────────────────── */

const STORES = ["Kaufland", "Lidl", "Carrefour", "Mega Image", "Auchan", "Profi", "Penny", "Selgros"];

function toNum(v) {
  const n = parseFloat(String(v ?? "").replace(",", "."));
  return Number.isNaN(n) ? NaN : n;
}

function newItemDraft(categoryId) {
  return {
    k: `n${Date.now()}${Math.random()}`,
    id: null,
    productName: "",
    price: "",
    quantity: "1",
    categoryId,
  };
}

function draftFromItem(item) {
  const raw = item.raw || {};
  if (item.kind === "receipt") {
    return {
      kind: "receipt",
      id: item.id,
      storeName: raw.storeName || "",
      city: raw.city || "",
      country: raw.country || "",
      currency: raw.currency || "RON",
      date: dateParts(toDate(raw.date || raw.createdAt)),
      total: raw.totalAmount != null ? String(raw.totalAmount) : "",
      items: (raw.items || []).map((it, i) => ({
        k: `i${it.id ?? i}`,
        id: it.id ?? null,
        productName: it.productName || "",
        price: it.price != null ? String(it.price) : "",
        quantity: String(it.quantity ?? 1),
        categoryId: it.category?.id ?? null,
      })),
    };
  }
  return {
    kind: "manual",
    id: item.id,
    date: dateParts(toDate(raw.date || raw.createdAt)),
    title: raw.title || "",
    amount: raw.amount != null ? String(raw.amount) : "",
    categoryId: raw.category?.id ?? null,
  };
}

function draftValid(d) {
  if (!d) return false;
  if (!partsToDate(d.date)) return false;
  if (d.kind === "manual") return toNum(d.amount) > 0;
  if (!d.storeName.trim()) return false;
  const t = toNum(d.total);
  if (Number.isNaN(t) || t < 0) return false;
  return d.items.every(
    (it) =>
      it.productName.trim() &&
      !Number.isNaN(toNum(it.price)) &&
      toNum(it.price) >= 0 &&
      parseInt(it.quantity, 10) >= 1
  );
}

function itemsSum(items) {
  return items.reduce((sum, it) => {
    const p = toNum(it.price);
    const q = parseInt(it.quantity, 10);
    return sum + (Number.isNaN(p) ? 0 : p) * (Number.isNaN(q) ? 1 : q);
  }, 0);
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function dateParts(dt) {
  const d = dt || new Date();
  return {
    d: String(d.getDate()),
    m: String(d.getMonth() + 1),
    y: String(d.getFullYear()),
    hh: pad2(d.getHours()),
    mi: pad2(d.getMinutes()),
  };
}

function partsToDate(p) {
  if (!p) return null;
  const y = parseInt(p.y, 10);
  const m = parseInt(p.m, 10);
  const d = parseInt(p.d, 10);
  const hh = parseInt(p.hh, 10);
  const mi = parseInt(p.mi, 10);
  if ([y, m, d, hh, mi].some(Number.isNaN)) return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mi < 0 || mi > 59)
    return null;
  const dt = new Date(y, m - 1, d, hh, mi);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function toIso(dt) {
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}T${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:00`;
}

function DateField({ value, onChange }) {
  const valid = partsToDate(value) !== null;

  const box = (key, label, width, max) => (
    <View style={{ width }}>
      <Text style={styles.miniLabel}>{label}</Text>
      <TextInput
        style={[
          styles.fieldInput,
          styles.itemInput,
          { textAlign: "center", paddingHorizontal: 4 },
          !valid && { borderWidth: 1, borderColor: "#F1A9A0" },
        ]}
        value={value[key]}
        onChangeText={(v) => onChange({ ...value, [key]: v.replace(/[^0-9]/g, "").slice(0, max) })}
        keyboardType="number-pad"
        maxLength={max}
        selectTextOnFocus
      />
    </View>
  );

  const setDay = (daysAgo) => {
    const cur = partsToDate(value) || new Date();
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    d.setHours(cur.getHours(), cur.getMinutes());
    onChange(dateParts(d));
  };

  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>Data și ora</Text>
      <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-end" }}>
        {box("d", "Zi", 50, 2)}
        {box("m", "Lună", 50, 2)}
        {box("y", "An", 72, 4)}
        <View style={{ width: 6 }} />
        {box("hh", "Ora", 50, 2)}
        {box("mi", "Min", 50, 2)}
      </View>
      <View style={{ flexDirection: "row", gap: 8, marginTop: 2 }}>
        <Pressable style={styles.chip} onPress={() => setDay(0)}>
          <Text style={styles.chipText}>Azi</Text>
        </Pressable>
        <Pressable style={styles.chip} onPress={() => setDay(1)}>
          <Text style={styles.chipText}>Ieri</Text>
        </Pressable>
      </View>
      {!valid && <Text style={[styles.fieldHint, { color: C.danger }]}>Data nu este validă.</Text>}
    </View>
  );
}

function CategoryChips({ categories, value, onChange }) {
  return (
    <View style={styles.chipsWrap}>
      {categories.map((cat) => {
        const active = value === cat.id;
        return (
          <Pressable
            key={cat.id}
            style={[styles.chip, active && styles.chipActive]}
            onPress={() => onChange(cat.id)}
          >
            <Text style={[styles.chipText, active && styles.chipTextActive]}>
              {cat.icon ? `${cat.icon} ` : ""}
              {cat.name}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function EditSheet({ draft, setDraft, categories, onClose, onSave, saving, error }) {
  const [openCat, setOpenCat] = useState(null);

  const valid = draftValid(draft);
  const isReceipt = draft?.kind === "receipt";

  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const setItem = (k, patch) =>
    setDraft((d) => ({ ...d, items: d.items.map((it) => (it.k === k ? { ...it, ...patch } : it)) }));
  const removeItem = (k) => setDraft((d) => ({ ...d, items: d.items.filter((it) => it.k !== k) }));
  const addItem = () => {
    const def = categories.find((c) => String(c.name).toLowerCase() === "altele") || categories[0];
    setDraft((d) => ({ ...d, items: [...d.items, newItemDraft(def?.id ?? null)] }));
  };
  const catName = (id) => categories.find((c) => c.id === id)?.name || "Altele";

  return (
    <Modal visible={!!draft} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.sheetWrap}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        {draft && (
          <View style={[styles.sheet, { maxHeight: "92%" }]}>
            <View style={styles.grabber} />
            <View style={styles.editHeader}>
              <Text style={styles.sheetTitle}>{isReceipt ? "Modifică bonul" : "Modifică cheltuiala"}</Text>
              <Pressable onPress={onClose} hitSlop={10}>
                <Text style={styles.link}>Anulează</Text>
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 14, paddingBottom: 6 }}
            >
              {isReceipt ? (
                <>
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>Magazin</Text>
                    <TextInput
                      style={styles.fieldInput}
                      value={draft.storeName}
                      onChangeText={(v) => set({ storeName: v })}
                      placeholder="ex: Kaufland"
                      placeholderTextColor="#94A3B8"
                      autoCapitalize="words"
                    />
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      keyboardShouldPersistTaps="handled"
                      contentContainerStyle={styles.chipsRow}
                    >
                      {STORES.map((st) => {
                        const active = draft.storeName.trim().toLowerCase() === st.toLowerCase();
                        return (
                          <Pressable
                            key={st}
                            style={[styles.chip, active && styles.chipActive]}
                            onPress={() => set({ storeName: st })}
                          >
                            <Text style={[styles.chipText, active && styles.chipTextActive]}>{st}</Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>

                  <DateField value={draft.date} onChange={(v) => set({ date: v })} />

                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <View style={[styles.field, { flex: 1 }]}>
                      <Text style={styles.fieldLabel}>Oraș</Text>
                      <TextInput
                        style={styles.fieldInput}
                        value={draft.city}
                        onChangeText={(v) => set({ city: v })}
                        placeholder="Oraș"
                        placeholderTextColor="#94A3B8"
                        autoCapitalize="words"
                      />
                    </View>
                    <View style={[styles.field, { flex: 1 }]}>
                      <Text style={styles.fieldLabel}>Țară</Text>
                      <TextInput
                        style={styles.fieldInput}
                        value={draft.country}
                        onChangeText={(v) => set({ country: v })}
                        placeholder="Țară"
                        placeholderTextColor="#94A3B8"
                        autoCapitalize="words"
                      />
                    </View>
                  </View>

                  <View style={styles.field}>
                    <View style={styles.cardHeader}>
                      <Text style={styles.fieldLabel}>Total bon ({draft.currency})</Text>
                      {draft.items.length > 0 && (
                        <Pressable
                          hitSlop={8}
                          onPress={() => set({ total: itemsSum(draft.items).toFixed(2) })}
                        >
                          <Text style={styles.link}>Din produse: {money(itemsSum(draft.items))}</Text>
                        </Pressable>
                      )}
                    </View>
                    <TextInput
                      style={styles.fieldInput}
                      value={draft.total}
                      onChangeText={(v) => set({ total: v })}
                      keyboardType="decimal-pad"
                      placeholder="0"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>

                  <View style={{ gap: 10 }}>
                    <Text style={styles.fieldLabel}>Produse ({draft.items.length})</Text>
                    {draft.items.map((it) => (
                      <View key={it.k} style={styles.itemCard}>
                        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                          <TextInput
                            style={[styles.fieldInput, styles.itemInput, { flex: 1 }]}
                            value={it.productName}
                            onChangeText={(v) => setItem(it.k, { productName: v })}
                            placeholder="Nume produs"
                            placeholderTextColor="#94A3B8"
                          />
                          <Pressable style={styles.itemRemove} onPress={() => removeItem(it.k)} hitSlop={6}>
                            <Text style={styles.itemRemoveText}>×</Text>
                          </Pressable>
                        </View>
                        <View style={{ flexDirection: "row", gap: 8 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.miniLabel}>Preț</Text>
                            <TextInput
                              style={[styles.fieldInput, styles.itemInput]}
                              value={it.price}
                              onChangeText={(v) => setItem(it.k, { price: v })}
                              keyboardType="decimal-pad"
                              placeholder="0"
                              placeholderTextColor="#94A3B8"
                            />
                          </View>
                          <View style={{ width: 76 }}>
                            <Text style={styles.miniLabel}>Buc.</Text>
                            <TextInput
                              style={[styles.fieldInput, styles.itemInput]}
                              value={it.quantity}
                              onChangeText={(v) => setItem(it.k, { quantity: v.replace(/[^0-9]/g, "") })}
                              keyboardType="number-pad"
                              placeholder="1"
                              placeholderTextColor="#94A3B8"
                            />
                          </View>
                        </View>
                        <Pressable
                          style={styles.catPick}
                          onPress={() => setOpenCat((k) => (k === it.k ? null : it.k))}
                        >
                          <Text style={styles.catPickText}>Categorie: {catName(it.categoryId)}</Text>
                          <Text style={styles.link}>{openCat === it.k ? "Închide" : "Schimbă"}</Text>
                        </Pressable>
                        {openCat === it.k && (
                          <CategoryChips
                            categories={categories}
                            value={it.categoryId}
                            onChange={(id) => {
                              setItem(it.k, { categoryId: id });
                              setOpenCat(null);
                            }}
                          />
                        )}
                      </View>
                    ))}
                    <Pressable style={styles.addItemBtn} onPress={addItem}>
                      <Text style={styles.addItemText}>+ Adaugă produs</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>Sumă (RON)</Text>
                    <TextInput
                      style={styles.fieldInput}
                      value={draft.amount}
                      onChangeText={(v) => set({ amount: v })}
                      keyboardType="decimal-pad"
                      placeholder="0"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                  <DateField value={draft.date} onChange={(v) => set({ date: v })} />
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>Titlu</Text>
                    <TextInput
                      style={styles.fieldInput}
                      value={draft.title}
                      onChangeText={(v) => set({ title: v })}
                      placeholder="Ce ai cumpărat?"
                      placeholderTextColor="#94A3B8"
                    />
                  </View>
                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>Categorie</Text>
                    <CategoryChips
                      categories={categories}
                      value={draft.categoryId}
                      onChange={(id) => set({ categoryId: id })}
                    />
                  </View>
                </>
              )}
            </ScrollView>

            {error ? (
              <View style={styles.authError}>
                <Text style={styles.authErrorText}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              style={[styles.btnPrimary, (!valid || saving) && styles.btnDisabled]}
              onPress={onSave}
              disabled={!valid || saving}
            >
              {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnPrimaryText}>Salvează modificările</Text>}
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}


/* ───────────────────────── budgets & savings goals ───────────────────────── */

function moneyShort(v) {
  const s = money(v);
  return s.endsWith(",00") ? s.slice(0, -3) : s;
}

function fmtDate(iso) {
  if (!iso) return "";
  const [y, m, d] = String(iso).split("-");
  return `${parseInt(d, 10)} ${MONTHS[parseInt(m, 10) - 1]} ${y}`;
}

function budgetColor(pct) {
  if (pct > 100) return C.danger;
  if (pct >= 80) return "#B45309";
  return C.brand;
}

function Progress({ pct, color }) {
  const w = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${w}%`, backgroundColor: color }]} />
    </View>
  );
}

async function apiJson(url, method, body) {
  const res = await fetchWithTimeout(
    url,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    15000
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Operația a eșuat. Încearcă din nou.");
  return data;
}

function SheetShell({ visible, onClose, title, children, footer }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.sheetWrap} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        {visible && (
          <View style={[styles.sheet, { maxHeight: "92%" }]}>
            <View style={styles.grabber} />
            <View style={styles.editHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {title}
              </Text>
              <Pressable onPress={onClose} hitSlop={10}>
                <Text style={styles.link}>Anulează</Text>
              </Pressable>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 14, paddingBottom: 6 }}
            >
              {children}
            </ScrollView>
            {footer}
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function BudgetSheet({ sheet, setSheet, categories, onSave, onDelete, saving, error, onClose }) {
  const set = (patch) => setSheet((s) => ({ ...s, ...patch }));
  const valid = !!sheet && sheet.categoryId != null && toNum(sheet.limit) > 0;
  const editing = sheet?.mode === "edit";
  const showScope = !!sheet && (sheet.mode === "new" || sheet.recurringRow);
  const monthName = sheet ? MONTH_NAMES[sheet.m - 1].toLowerCase() : "";

  return (
    <SheetShell
      visible={!!sheet}
      onClose={onClose}
      title={editing ? "Modifică bugetul" : "Buget nou"}
      footer={
        <View style={{ gap: 10 }}>
          {error ? (
            <View style={styles.authError}>
              <Text style={styles.authErrorText}>{error}</Text>
            </View>
          ) : null}
          <Pressable
            style={[styles.btnPrimary, (!valid || saving) && styles.btnDisabled]}
            onPress={onSave}
            disabled={!valid || saving}
          >
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnPrimaryText}>Salvează bugetul</Text>}
          </Pressable>
          {editing && (
            <Pressable style={[styles.deleteBtn, { flex: 0, alignSelf: "stretch" }]} onPress={onDelete} disabled={saving}>
              <Text style={styles.deleteBtnText}>Șterge bugetul</Text>
            </Pressable>
          )}
        </View>
      }
    >
      {sheet && (
        <>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Categorie</Text>
            {editing ? (
              <Text style={styles.budgetFixedCat}>{sheet.categoryName}</Text>
            ) : (
              <CategoryChips
                categories={categories}
                value={sheet.categoryId}
                onChange={(id) => set({ categoryId: id })}
              />
            )}
          </View>

          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Cât vrei să cheltui cel mult (RON)</Text>
            <TextInput
              style={[styles.fieldInput, styles.bigInput]}
              value={sheet.limit}
              onChangeText={(v) => set({ limit: v })}
              keyboardType="decimal-pad"
              placeholder="500"
              placeholderTextColor="#CBD5E1"
              autoFocus={!editing}
            />
          </View>

          {showScope && (
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Când se aplică</Text>
              <Segmented
                value={sheet.scope}
                onChange={(v) => set({ scope: v })}
                options={[
                  { value: "recurring", label: "În fiecare lună" },
                  { value: "month", label: `Doar ${monthName}` },
                ]}
              />
              <Text style={styles.fieldHint}>
                {sheet.scope === "recurring"
                  ? "Se aplică automat în toate lunile, inclusiv în cele viitoare."
                  : `Se aplică doar în ${monthName} ${sheet.y} și are prioritate față de bugetul lunar, dacă ai unul.`}
              </Text>
            </View>
          )}
        </>
      )}
    </SheetShell>
  );
}

function GoalSheet({ sheet, setSheet, onSave, onDelete, saving, error, onClose }) {
  const set = (patch) => setSheet((s) => ({ ...s, ...patch }));
  const editing = sheet?.mode === "edit";
  const deadlineOk =
    !sheet?.hasDeadline || partsToDate({ d: sheet.d, m: sheet.m, y: sheet.y, hh: "0", mi: "0" }) !== null;
  const valid =
    !!sheet &&
    sheet.title.trim().length > 0 &&
    toNum(sheet.target) > 0 &&
    (editing || sheet.current.trim() === "" || toNum(sheet.current) >= 0) &&
    deadlineOk;

  const preset = (months) => {
    const dt = new Date();
    dt.setMonth(dt.getMonth() + months);
    set({ hasDeadline: true, d: String(dt.getDate()), m: String(dt.getMonth() + 1), y: String(dt.getFullYear()) });
  };

  const dateBox = (key, label, width, max) => (
    <View style={{ width }}>
      <Text style={styles.miniLabel}>{label}</Text>
      <TextInput
        style={[
          styles.fieldInput,
          styles.itemInput,
          { textAlign: "center", paddingHorizontal: 4 },
          !deadlineOk && { borderWidth: 1, borderColor: "#F1A9A0" },
        ]}
        value={sheet[key]}
        onChangeText={(v) => set({ [key]: v.replace(/[^0-9]/g, "").slice(0, max) })}
        keyboardType="number-pad"
        maxLength={max}
        selectTextOnFocus
      />
    </View>
  );

  return (
    <SheetShell
      visible={!!sheet}
      onClose={onClose}
      title={editing ? "Modifică obiectivul" : "Obiectiv nou"}
      footer={
        <View style={{ gap: 10 }}>
          {error ? (
            <View style={styles.authError}>
              <Text style={styles.authErrorText}>{error}</Text>
            </View>
          ) : null}
          <Pressable
            style={[styles.btnPrimary, (!valid || saving) && styles.btnDisabled]}
            onPress={onSave}
            disabled={!valid || saving}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.btnPrimaryText}>{editing ? "Salvează" : "Creează obiectivul"}</Text>
            )}
          </Pressable>
          {editing && (
            <Pressable style={[styles.deleteBtn, { flex: 0, alignSelf: "stretch" }]} onPress={onDelete} disabled={saving}>
              <Text style={styles.deleteBtnText}>Șterge obiectivul</Text>
            </Pressable>
          )}
        </View>
      }
    >
      {sheet && (
        <>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Pentru ce strângi?</Text>
            <TextInput
              style={styles.fieldInput}
              value={sheet.title}
              onChangeText={(v) => set({ title: v })}
              placeholder="ex: Vacanță, Laptop nou"
              placeholderTextColor="#94A3B8"
              autoCapitalize="sentences"
              autoFocus={!editing}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Cât vrei să strângi (RON)</Text>
            <TextInput
              style={[styles.fieldInput, styles.bigInput]}
              value={sheet.target}
              onChangeText={(v) => set({ target: v })}
              keyboardType="decimal-pad"
              placeholder="5000"
              placeholderTextColor="#CBD5E1"
            />
          </View>

          {!editing && (
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Ai deja ceva strâns? (opțional)</Text>
              <TextInput
                style={styles.fieldInput}
                value={sheet.current}
                onChangeText={(v) => set({ current: v })}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor="#94A3B8"
              />
            </View>
          )}

          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Termen (opțional)</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.chipsRow}
            >
              <Pressable
                style={[styles.chip, !sheet.hasDeadline && styles.chipActive]}
                onPress={() => set({ hasDeadline: false })}
              >
                <Text style={[styles.chipText, !sheet.hasDeadline && styles.chipTextActive]}>Fără termen</Text>
              </Pressable>
              {[
                [3, "+3 luni"],
                [6, "+6 luni"],
                [12, "+1 an"],
              ].map(([n, label]) => (
                <Pressable key={label} style={styles.chip} onPress={() => preset(n)}>
                  <Text style={styles.chipText}>{label}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {sheet.hasDeadline && (
              <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-end", marginTop: 4 }}>
                {dateBox("d", "Zi", 54, 2)}
                {dateBox("m", "Lună", 54, 2)}
                {dateBox("y", "An", 76, 4)}
              </View>
            )}
            {!deadlineOk && <Text style={[styles.fieldHint, { color: C.danger }]}>Data nu este validă.</Text>}
            {sheet.hasDeadline && deadlineOk && (
              <Text style={styles.fieldHint}>Îți arăt cât ai de pus deoparte pe lună ca să ajungi la timp.</Text>
            )}
          </View>
        </>
      )}
    </SheetShell>
  );
}

function AdjustSheet({ sheet, setSheet, onSave, saving, error, onClose }) {
  const set = (patch) => setSheet((s) => ({ ...s, ...patch }));
  const goal = sheet?.goal;
  const amount = toNum(sheet?.amount);
  const adding = sheet?.mode === "add";
  const current = Number(goal?.currentAmount) || 0;
  const valid = !!sheet && amount > 0 && (adding || amount <= current);

  return (
    <SheetShell
      visible={!!sheet}
      onClose={onClose}
      title={goal ? goal.title : ""}
      footer={
        <View style={{ gap: 10 }}>
          {error ? (
            <View style={styles.authError}>
              <Text style={styles.authErrorText}>{error}</Text>
            </View>
          ) : null}
          <Pressable
            style={[styles.btnPrimary, (!valid || saving) && styles.btnDisabled]}
            onPress={onSave}
            disabled={!valid || saving}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.btnPrimaryText}>
                {adding ? "Adaugă" : "Retrage"}
                {valid ? ` ${moneyShort(amount)} RON` : ""}
              </Text>
            )}
          </Pressable>
        </View>
      }
    >
      {sheet && goal && (
        <>
          <Segmented
            value={sheet.mode}
            onChange={(v) => set({ mode: v })}
            options={[
              { value: "add", label: "Adaugă bani" },
              { value: "withdraw", label: "Retrage bani" },
            ]}
          />
          <Text style={styles.muted}>
            Acum ai strâns {moneyShort(goal.currentAmount)} din {moneyShort(goal.targetAmount)} RON.
          </Text>
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>Suma (RON)</Text>
            <TextInput
              style={[styles.fieldInput, styles.bigInput]}
              value={sheet.amount}
              onChangeText={(v) => set({ amount: v })}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor="#CBD5E1"
              autoFocus
            />
            {!adding && amount > current && (
              <Text style={[styles.fieldHint, { color: C.danger }]}>Nu poți retrage mai mult decât ai strâns.</Text>
            )}
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chipsRow}
          >
            {[50, 100, 200, 500].map((n) => (
              <Pressable
                key={n}
                style={styles.chip}
                onPress={() => set({ amount: String((Number.isNaN(amount) ? 0 : amount) + n) })}
              >
                <Text style={styles.chipText}>+{n}</Text>
              </Pressable>
            ))}
            {!adding && current > 0 && (
              <Pressable style={styles.chip} onPress={() => set({ amount: String(current) })}>
                <Text style={styles.chipText}>Tot</Text>
              </Pressable>
            )}
          </ScrollView>
        </>
      )}
    </SheetShell>
  );
}

/* ───────────────────────── authentication ───────────────────────── */

function AuthScreen({ onAuthed }) {
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const emailRef = useRef(null);
  const passRef = useRef(null);

  const isRegister = mode === "register";
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const canSubmit =
    !busy && emailOk && password.length >= (isRegister ? 3 : 1) && (!isRegister || name.trim().length > 0);

  function switchMode(next) {
    setMode(next);
    setErr("");
  }

  async function submit() {
    if (!canSubmit) return;
    Keyboard.dismiss();
    setBusy(true);
    setErr("");
    try {
      const res = await fetchWithTimeout(
        `${API_BASE}/auth/${isRegister ? "register" : "login"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
        },
        15000
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Ceva nu a mers. Încearcă din nou.");
      await onAuthed(data);
    } catch (e) {
      if (e.name === "AbortError") setErr("Serverul nu răspunde. Încearcă din nou.");
      else if (String(e.message).includes("Network request failed"))
        setErr("Nu mă pot conecta la server. Verifică Wi-Fi-ul și că backend-ul rulează.");
      else setErr(e.message);
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor={C.bg} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        <ScrollView
          contentContainerStyle={styles.authContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View style={{ gap: 6, marginBottom: 8 }}>
            <Text style={styles.authBrand}>SmartMoney</Text>
            <Text style={styles.authTagline}>
              {isRegister ? "Creează-ți contul și începe să-ți urmărești banii." : "Bine ai revenit. Conectează-te ca să continui."}
            </Text>
          </View>

          <Segmented
            value={mode}
            onChange={switchMode}
            options={[
              { value: "login", label: "Autentificare" },
              { value: "register", label: "Cont nou" },
            ]}
          />

          <View style={styles.authCard}>
            {isRegister && (
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>Nume</Text>
                <TextInput
                  style={styles.fieldInput}
                  placeholder="Cum te cheamă?"
                  placeholderTextColor="#94A3B8"
                  value={name}
                  onChangeText={setName}
                  autoCapitalize="words"
                  autoComplete="name"
                  textContentType="name"
                  returnKeyType="next"
                  onSubmitEditing={() => emailRef.current?.focus()}
                />
              </View>
            )}

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Email</Text>
              <TextInput
                ref={emailRef}
                style={styles.fieldInput}
                placeholder="nume@exemplu.ro"
                placeholderTextColor="#94A3B8"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                autoComplete="email"
                textContentType="emailAddress"
                returnKeyType="next"
                onSubmitEditing={() => passRef.current?.focus()}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Parolă</Text>
              <View style={styles.pwRow}>
                <TextInput
                  ref={passRef}
                  style={[styles.fieldInput, { flex: 1 }]}
                  placeholder={isRegister ? "Minim 3 caractere" : "Parola ta"}
                  placeholderTextColor="#94A3B8"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPw}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete={isRegister ? "new-password" : "password"}
                  textContentType={isRegister ? "newPassword" : "password"}
                  returnKeyType="go"
                  onSubmitEditing={submit}
                />
                <Pressable onPress={() => setShowPw((p) => !p)} hitSlop={8} style={styles.pwToggle}>
                  <Text style={styles.link}>{showPw ? "Ascunde" : "Arată"}</Text>
                </Pressable>
              </View>
              {isRegister && password.length > 0 && password.length < 3 && (
                <Text style={styles.fieldHint}>Încă {3 - password.length} caractere.</Text>
              )}
            </View>

            {err ? (
              <View style={styles.authError}>
                <Text style={styles.authErrorText}>{err}</Text>
              </View>
            ) : null}

            <Pressable
              style={[styles.btnPrimary, !canSubmit && styles.btnDisabled]}
              onPress={submit}
              disabled={!canSubmit}
            >
              {busy ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.btnPrimaryText}>{isRegister ? "Creează cont" : "Conectează-te"}</Text>
              )}
            </Pressable>
          </View>

          <Pressable onPress={() => switchMode(isRegister ? "login" : "register")} hitSlop={8}>
            <Text style={styles.authSwitch}>
              {isRegister ? "Ai deja cont? " : "Nu ai cont? "}
              <Text style={styles.link}>{isRegister ? "Conectează-te" : "Creează unul"}</Text>
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(SESSION_KEY);
        if (raw) {
          const saved = JSON.parse(raw);
          try {
            const res = await fetchWithTimeout(`${API_BASE}/users/${saved.id}`, {}, 8000);
            if (res.status === 404) {
              await AsyncStorage.removeItem(SESSION_KEY);
            } else if (res.ok) {
              setUser(await res.json());
            } else {
              setUser(saved);
            }
          } catch {
            setUser(saved); // server unreachable: keep the saved session
          }
        }
      } catch {
        /* no saved session */
      } finally {
        setReady(true);
      }
    })();
  }, []);

  async function handleAuthed(u) {
    const safe = { id: u.id, name: u.name, email: u.email };
    try {
      await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(safe));
    } catch {
      /* session just won't persist */
    }
    setUser(safe);
  }

  async function handleLogout() {
    try {
      await AsyncStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignore */
    }
    setUser(null);
  }

  if (!ready) {
    return (
      <SafeAreaView style={[styles.root, { alignItems: "center", justifyContent: "center" }]}>
        <ActivityIndicator color={C.brand} />
      </SafeAreaView>
    );
  }
  if (!user) return <AuthScreen onAuthed={handleAuthed} />;
  return <MainApp key={user.id} user={user} onLogout={handleLogout} />;
}

const num = { fontVariant: ["tabular-nums"] };

const styles = StyleSheet.create({
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: C.line, overflow: "hidden" },
  progressFill: { height: 8, borderRadius: 4 },
  bigInput: { fontSize: 28, fontWeight: "700", paddingVertical: 12, ...num },
  budgetFixedCat: { fontSize: 17, fontWeight: "600", color: C.ink },
  monthSwitch: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  monthSwitchBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  monthSwitchArrow: { fontSize: 24, lineHeight: 26, color: C.ink, fontWeight: "600" },
  monthSwitchText: { fontSize: 17, fontWeight: "700", color: C.ink },
  budgetCard: { backgroundColor: C.surface, borderRadius: 16, padding: 16, gap: 10 },
  budgetTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  budgetName: { flex: 1, fontSize: 16, fontWeight: "600", color: C.ink },
  budgetAmounts: { fontSize: 14, fontWeight: "600", color: C.ink, ...num },
  budgetBottom: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  budgetMsg: { flex: 1, fontSize: 13, color: C.sub },
  badge: {
    fontSize: 11,
    color: C.sub,
    backgroundColor: C.bg,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: "hidden",
  },
  goalCard: { backgroundColor: C.surface, borderRadius: 16, padding: 16, gap: 14 },
  goalTitle: { flex: 1, fontSize: 17, fontWeight: "700", color: C.ink },
  goalPct: { fontSize: 17, fontWeight: "700", color: C.brand, ...num },
  goalInfo: { fontSize: 13, color: C.sub, lineHeight: 18 },
  goalBtns: { flexDirection: "row", gap: 10 },
  monthChart: { flexDirection: "row", alignItems: "flex-end", gap: 4, height: 112 },
  monthChartScroll: { gap: 4, paddingRight: 4 },
  monthCol: { width: MONTH_COL_W, alignItems: "center", justifyContent: "flex-end", gap: 3, height: 130 },
  monthColYearStart: { borderLeftWidth: 1, borderLeftColor: C.line },
  monthYear: { fontSize: 10, fontWeight: "700", color: C.ink, height: 13 },
  chartHint: { fontSize: 12, color: C.sub, textAlign: "center" },
  monthBarArea: { height: 84, width: "100%", justifyContent: "flex-end", alignItems: "center" },
  monthBar: { width: "72%", maxWidth: 22, borderRadius: 5, backgroundColor: "#CBD5E1" },
  monthBarFuture: { backgroundColor: "#E2E8F0" },
  monthBarOn: { backgroundColor: C.brand },
  monthLabel: { fontSize: 10, color: C.sub },
  monthLabelOn: { color: C.brand, fontWeight: "700" },
  periodSummary: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: 2 },
  periodTitle: { fontSize: 15, fontWeight: "700", color: C.ink },
  periodTotal: { fontSize: 15, fontWeight: "700", color: C.ink, ...num },
  monthHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    paddingTop: 12,
    paddingHorizontal: 4,
  },
  monthHeaderText: { fontSize: 15, fontWeight: "700", color: C.ink },
  monthHeaderTotal: { fontSize: 13, color: C.sub, ...num },
  rowActions: { flexDirection: "row", gap: 10, marginTop: 12, marginHorizontal: 4 },
  editBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "#8CCBC2",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.brandSoft,
  },
  editBtnText: { color: C.brand, fontWeight: "700", fontSize: 16 },
  editHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  itemCard: { backgroundColor: C.bg, borderRadius: 14, padding: 12, gap: 8 },
  itemInput: { backgroundColor: C.surface, paddingVertical: 10, fontSize: 15 },
  itemRemove: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.dangerSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  itemRemoveText: { color: C.danger, fontSize: 20, lineHeight: 22, fontWeight: "700" },
  miniLabel: { fontSize: 11, color: C.sub, marginBottom: 4, fontWeight: "600" },
  catPick: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 2 },
  catPickText: { color: C.sub, fontSize: 13 },
  addItemBtn: {
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: C.brand,
    paddingVertical: 12,
    alignItems: "center",
  },
  addItemText: { color: C.brand, fontWeight: "600", fontSize: 14 },
  deleteBtn: {
    flex: 1,
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "#F1A9A0",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.dangerSoft,
  },
  deleteBtnText: { color: C.danger, fontWeight: "700", fontSize: 16 },
  avatarBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.brandSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarBtnText: { color: C.brand, fontSize: 17, fontWeight: "700" },
  authContent: { flexGrow: 1, justifyContent: "center", padding: 20, gap: 16 },
  authBrand: { fontSize: 34, fontWeight: "800", color: C.ink, letterSpacing: -0.8 },
  authTagline: { fontSize: 15, color: C.sub, lineHeight: 21 },
  authCard: { backgroundColor: C.surface, borderRadius: 18, padding: 18, gap: 14 },
  field: { gap: 6 },
  fieldLabel: { fontSize: 13, fontWeight: "600", color: C.ink },
  fieldInput: {
    backgroundColor: C.bg,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    color: C.ink,
  },
  fieldHint: { fontSize: 12, color: C.sub },
  pwRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  pwToggle: { paddingHorizontal: 4 },
  authError: { backgroundColor: C.dangerSoft, borderRadius: 10, padding: 12 },
  authErrorText: { color: C.danger, fontSize: 14, lineHeight: 19 },
  authSwitch: { textAlign: "center", color: C.sub, fontSize: 14, paddingVertical: 4 },
  root: {
    flex: 1,
    backgroundColor: C.bg,
    paddingTop: Platform.OS === "android" ? StatusBar.currentHeight || 0 : 0,
  },
  scrollContent: { padding: 16, paddingBottom: 32, gap: 14 },

  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  h1: { fontSize: 26, fontWeight: "700", color: C.ink, letterSpacing: -0.4 },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  liveText: { fontSize: 12, color: C.sub },

  hero: { backgroundColor: C.ink, borderRadius: 20, padding: 20 },
  heroLabel: { color: "#94A3B8", fontSize: 14 },
  heroValue: { color: "#fff", fontSize: 38, fontWeight: "700", marginTop: 6, letterSpacing: -1, ...num },
  heroCurrency: { fontSize: 18, fontWeight: "500", color: "#94A3B8", letterSpacing: 0 },
  heroStats: { flexDirection: "row", gap: 32, marginTop: 18 },
  heroStatValue: { color: "#fff", fontSize: 20, fontWeight: "600", ...num },
  heroStatLabel: { color: "#94A3B8", fontSize: 12, marginTop: 2 },

  actions: { flexDirection: "row", gap: 10 },
  btnPrimary: {
    backgroundColor: C.brand,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 50,
  },
  btnPrimaryText: { color: "#fff", fontWeight: "600", fontSize: 15 },
  btnSecondary: {
    backgroundColor: C.surface,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 50,
    borderWidth: 1,
    borderColor: C.line,
  },
  btnSecondaryText: { color: C.ink, fontWeight: "600", fontSize: 15 },
  btnDisabled: { opacity: 0.4 },

  askBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.brandSoft,
    borderRadius: 14,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 8,
    gap: 8,
  },
  askText: { flex: 1, color: C.brand, fontWeight: "500", fontSize: 14 },
  askArrow: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  askArrowText: { color: "#fff", fontSize: 22, lineHeight: 25, fontWeight: "600" },

  card: { backgroundColor: C.surface, borderRadius: 16, padding: 16, gap: 12 },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardTitle: { fontSize: 16, fontWeight: "600", color: C.ink },
  link: { color: C.brand, fontWeight: "600", fontSize: 13 },
  muted: { color: C.sub, fontSize: 14, lineHeight: 20 },

  catRow: { gap: 6 },
  catTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 },
  catName: { flex: 1, color: C.ink, fontSize: 14, fontWeight: "500" },
  catAmount: { color: C.ink, fontSize: 14, fontWeight: "600", ...num },
  barTrack: { height: 6, borderRadius: 3, backgroundColor: C.line, overflow: "hidden" },
  barFill: { height: 6, borderRadius: 3 },

  listCard: { backgroundColor: C.surface, borderRadius: 16, overflow: "hidden" },
  row: { paddingVertical: 10, paddingHorizontal: 2 },
  rowMain: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 18, fontWeight: "700" },
  rowTitle: { color: C.ink, fontSize: 15, fontWeight: "600" },
  rowSub: { color: C.sub, fontSize: 12, marginTop: 2 },
  rowAmount: { color: C.ink, fontSize: 15, fontWeight: "600", ...num },
  rowCurrency: { fontSize: 11, color: C.sub, fontWeight: "500" },
  rowHint: { color: C.brand, fontSize: 11, marginTop: 2, fontWeight: "500" },
  itemsBox: {
    marginTop: 10,
    marginHorizontal: 4,
    padding: 12,
    backgroundColor: "#F8FAFC",
    borderRadius: 12,
    gap: 6,
  },
  itemLine: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  itemName: { flex: 1, color: C.ink, fontSize: 13 },
  itemPrice: { color: C.sub, fontSize: 13, ...num },

  plusBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  plusText: { color: "#fff", fontSize: 24, lineHeight: 26, fontWeight: "500" },

  segmented: { flexDirection: "row", backgroundColor: "#E8ECF1", borderRadius: 12, padding: 3 },
  segItem: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: "center" },
  segItemActive: { backgroundColor: C.surface },
  segText: { color: C.sub, fontWeight: "500", fontSize: 13 },
  segTextActive: { color: C.ink, fontWeight: "600" },

  /* chat */
  chatContent: { padding: 16, paddingBottom: 8, gap: 8, flexGrow: 1 },
  chatEmpty: { flex: 1, justifyContent: "center", gap: 10, paddingVertical: 24 },
  suggestions: { gap: 8, marginTop: 8 },
  suggestion: {
    backgroundColor: C.surface,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: C.line,
  },
  suggestionText: { color: C.ink, fontSize: 14 },
  bubbleRow: { flexDirection: "row" },
  bubbleRowMine: { justifyContent: "flex-end" },
  bubble: { maxWidth: "86%", borderRadius: 18, paddingVertical: 10, paddingHorizontal: 14 },
  bubbleMine: { backgroundColor: C.ink, borderBottomRightRadius: 6 },
  bubbleAi: { backgroundColor: C.surface, borderBottomLeftRadius: 6 },
  bubbleFailed: { backgroundColor: C.dangerSoft },
  bubbleText: { color: C.ink, fontSize: 15, lineHeight: 22 },
  bubbleTextMine: { color: "#fff" },
  failedText: { color: C.danger, fontSize: 12, marginTop: 4 },
  typing: { flexDirection: "row", gap: 5, paddingVertical: 14 },
  typingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.sub },

  inputBar: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: C.bg,
    borderTopWidth: 1,
    borderTopColor: C.line,
  },
  chatInput: {
    flex: 1,
    backgroundColor: C.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === "ios" ? 11 : 8,
    paddingBottom: Platform.OS === "ios" ? 11 : 8,
    minHeight: 44,
    maxHeight: 120,
    fontSize: 15,
    color: C.ink,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: C.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtnOff: { backgroundColor: "#CBD5E1" },
  sendText: { color: "#fff", fontSize: 22, fontWeight: "700", lineHeight: 26 },

  /* tab bar */
  tabBar: {
    flexDirection: "row",
    backgroundColor: C.surface,
    borderTopWidth: 1,
    borderTopColor: C.line,
  },
  tabItem: { flex: 1, alignItems: "center", paddingBottom: 12, gap: 8 },
  tabIndicator: { height: 3, width: 28, borderRadius: 2, backgroundColor: "transparent" },
  tabIndicatorOn: { backgroundColor: C.brand },
  tabLabel: { fontSize: 12, color: C.sub, fontWeight: "500" },
  tabLabelOn: { color: C.brand, fontWeight: "700" },

  /* toast + overlay */
  toastWrap: {
    position: "absolute",
    top: Platform.OS === "ios" ? 54 : (StatusBar.currentHeight || 0) + 10,
    left: 16,
    right: 16,
  },
  toast: { borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16 },
  toastOk: { backgroundColor: C.ink },
  toastError: { backgroundColor: C.dangerSoft, borderWidth: 1, borderColor: "#F5C2BD" },
  toastText: { color: "#fff", fontSize: 14, fontWeight: "500" },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(15,23,42,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  overlayCard: {
    backgroundColor: C.surface,
    borderRadius: 16,
    paddingVertical: 20,
    paddingHorizontal: 28,
    alignItems: "center",
    gap: 10,
  },
  overlayText: { color: C.ink, fontWeight: "500" },

  /* bottom sheet */
  sheetWrap: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(15,23,42,0.4)" },
  sheet: {
    backgroundColor: C.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 28,
    gap: 14,
  },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: C.line },
  sheetTitle: { fontSize: 18, fontWeight: "700", color: C.ink },
  amountRow: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  amountInput: { flex: 1, fontSize: 44, fontWeight: "700", color: C.ink, padding: 0, ...num },
  amountCurrency: { fontSize: 18, color: C.sub, fontWeight: "600" },
  input: {
    backgroundColor: C.bg,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: C.ink,
  },
  chipsRow: { gap: 8, paddingVertical: 2 },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.surface,
  },
  chipActive: { backgroundColor: C.brand, borderColor: C.brand },
  chipText: { fontSize: 13, color: C.ink, fontWeight: "500" },
  chipTextActive: { color: "#fff", fontWeight: "600" },
});
