"use client";
// The ReWash Club iPhone app (mobile/) is a native shell that loads this same
// site. Inside it, window.Capacitor is present and native plugins can be
// called. In Safari and on desktop everything here does nothing.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { useSyncExternalStore } from "react";

export const isNativeApp = () => {
  try {
    return typeof window !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

// True only inside the iPhone app. False during server render, and React
// switches it after hydration so the markup still matches.
const noSubscribe = () => () => {};
export function useIsNativeApp() {
  return useSyncExternalStore(noSubscribe, isNativeApp, () => false);
}

// The parts of @capacitor/push-notifications and @capacitor/app this site
// uses. The plugins themselves are compiled into the iPhone app.
type PermissionState = "prompt" | "prompt-with-rationale" | "granted" | "denied";
export type PushTap = {
  actionId: string;
  notification: { data?: Record<string, unknown> };
};
type PushPlugin = {
  checkPermissions(): Promise<{ receive: PermissionState }>;
  requestPermissions(): Promise<{ receive: PermissionState }>;
  register(): Promise<void>;
  removeAllDeliveredNotifications(): Promise<void>;
  addListener(event: "registration", fn: (token: { value: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "registrationError", fn: (error: { error: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "pushNotificationActionPerformed", fn: (tap: PushTap) => void): Promise<PluginListenerHandle>;
};
type AppPlugin = {
  addListener(event: "resume", fn: () => void): Promise<PluginListenerHandle>;
  getInfo(): Promise<{ version: string; build: string }>;
};

export const PushNotifications = registerPlugin<PushPlugin>("PushNotifications");
export const NativeAppInfo = registerPlugin<AppPlugin>("App");
