"use client";
// Runs on every page. Inside the iPhone app it turns on push notifications
// for staff, opens the right admin screen when one is tapped, and stops
// pushes to the phone when someone signs out. Outside the app it does nothing.
import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { supabase } from "./supabase";
import { alertTarget, sectionSlug, storeOpenTarget } from "./admin-links";
import { isNativeApp, NativeAppInfo, PushNotifications, type PushTap } from "./native-app";

const TOKEN_KEY = "rewash:push-token";
const STAFF_ROLES = new Set(["admin", "technician"]);

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

async function openFromPush(tap: PushTap) {
  const data = tap.notification?.data || {};
  const id = text(data.notification_id);
  const section = text(data.section);
  const target = alertTarget({
    section,
    member_id: text(data.member_id),
    event_type: text(data.event_type),
  });
  const { data: auth } = await supabase.auth.getSession();
  const userId = auth.session?.user.id;
  if (id && userId)
    void supabase
      .from("admin_notification_reads")
      .upsert(
        { notification_id: id, auth_user_id: userId },
        { onConflict: "notification_id,auth_user_id", ignoreDuplicates: true },
      );
  const screen = target.memberId ? target.section : section || "Dashboard";
  if (target.memberId) storeOpenTarget(target);
  const url = `/admin${screen === "Dashboard" ? "" : `#${sectionSlug(screen)}`}`;
  if (window.location.pathname === "/admin") {
    // Same page, new screen: swap the address and load it fresh.
    window.history.replaceState(null, "", url);
    window.location.reload();
  } else window.location.assign(url);
}

export default function NativeAppBridge() {
  useEffect(() => {
    if (!isNativeApp()) return;
    document.documentElement.classList.add("rw-native-app");
    // An app doesn't zoom like a web page: no pinch zoom, no zooming in on a
    // tapped field, and it stays at 100% when the Duo is opened or closed.
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta && !/user-scalable=no/.test(meta.content))
      meta.content = meta.content.replace(/,?\s*maximum-scale=[^,]*/g, "") + ", maximum-scale=1, user-scalable=no";
    // An older app build may not have a plugin yet: skip what isn't there.
    const hasPush = Capacitor.isPluginAvailable("PushNotifications");
    const hasApp = Capacitor.isPluginAvailable("App");
    if (!hasPush) return;
    let alive = true;
    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    const quiet = () => undefined;
    let version = "";
    if (hasApp)
      void NativeAppInfo.getInfo()
        .then((info) => (version = `${info.version} (${info.build})`))
        .catch(quiet);

    const saveToken = async (token: string) => {
      const { data } = await supabase.auth.getSession();
      if (!data.session || !STAFF_ROLES.has(data.session.user.app_metadata?.role)) return;
      const { error } = await supabase.rpc("register_push_device", {
        p_token: token,
        p_platform: "ios",
        p_app_version: version || null,
      });
      if (error) console.warn("Push token not saved:", error.message);
    };

    // Ask once, after a staff login. iOS shows its own Allow / Don't Allow.
    const turnOnPush = async () => {
      try {
        let { receive } = await PushNotifications.checkPermissions();
        if (receive === "prompt" || receive === "prompt-with-rationale")
          ({ receive } = await PushNotifications.requestPermissions());
        if (receive === "granted" && alive) await PushNotifications.register();
      } catch (error) {
        console.warn("Push notifications unavailable:", error);
      }
    };

    handles.push(
      PushNotifications.addListener("registration", ({ value }) => {
        localStorage.setItem(TOKEN_KEY, value);
        void saveToken(value);
      }),
      PushNotifications.addListener("registrationError", ({ error }) =>
        console.warn("Push registration failed:", error),
      ),
      PushNotifications.addListener("pushNotificationActionPerformed", (tap) => void openFromPush(tap)),
    );
    // Opening the app clears its notifications from the lock screen.
    const clear = () => void PushNotifications.removeAllDeliveredNotifications().catch(quiet);
    if (hasApp) handles.push(NativeAppInfo.addListener("resume", clear));
    handles.forEach((h) => void h.catch(quiet));
    clear();

    const check = (session: { user: { app_metadata?: Record<string, unknown> } } | null) => {
      if (session && STAFF_ROLES.has(String(session.user.app_metadata?.role || ""))) void turnOnPush();
    };
    void supabase.auth.getSession().then(({ data }) => check(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN") check(session);
      if (event === "SIGNED_OUT") {
        const token = localStorage.getItem(TOKEN_KEY);
        if (token) void supabase.rpc("forget_push_device", { p_token: token });
      }
    });

    return () => {
      alive = false;
      sub.subscription.unsubscribe();
      handles.forEach((h) => void h.then((x) => x.remove()).catch(quiet));
    };
  }, []);
  return null;
}
