import type { ComponentType } from "react"
import {
  createBrowserRouter,
  createRoutesFromElements,
  Navigate,
  Route,
} from "react-router-dom"

import App from "../App"
import { AppLoading } from "@/components/app-loading"

const lazyDefault = (loader: () => Promise<{ default: ComponentType }>) => async () => {
  const { default: Component } = await loader()
  return { Component }
}

const lazyNamed =
  <K extends string>(loader: () => Promise<Record<K, ComponentType>>, key: K) =>
  async () => {
    const mod = await loader()
    return { Component: mod[key] }
  }

// Shared lazy route modules reused across normal and demo trees
const lazyAppLayout = lazyNamed(() => import("@/components/sidebar/app-layout"), "AppLayout")
const lazyRoom = lazyDefault(() => import("../pages/rooms/Room"))
const lazyRoomAdmin = lazyDefault(() => import("../pages/rooms/RoomAdmin"))
const lazyRoomDisplay = lazyDefault(() => import("../pages/rooms/RoomDisplay"))
const lazyRoomEnded = lazyDefault(() => import("../pages/rooms/RoomEnded"))
const lazyRoomRecap = lazyDefault(() => import("../pages/rooms/RoomRecap"))
const lazyTracklist = lazyDefault(() => import("../pages/rooms/Tracklist"))

export const router = createBrowserRouter(
  createRoutesFromElements(
    <Route path="/" element={<App />} hydrateFallbackElement={<AppLoading />}>
      <Route path="*" lazy={lazyDefault(() => import("../pages/def/NotFound"))} />
      <Route
        path="/terms-and-conditions"
        lazy={lazyNamed(() => import("../pages/def/TermsAndConditions"), "TermsAndConditions")}
      />
      <Route
        path="/privacy-policy"
        lazy={lazyNamed(() => import("../pages/def/PrivacyPolicy"), "PrivacyPolicy")}
      />
      <Route path="/forgot-password" lazy={lazyDefault(() => import("../pages/auth/ForgotPassword"))} />
      <Route path="/reset-password" lazy={lazyDefault(() => import("../pages/auth/ResetPassword"))} />
      <Route path="/demo" lazy={lazyDefault(() => import("../pages/Demo"))} />
      <Route path="/vibe-search" lazy={lazyDefault(() => import("../pages/VibeSearch"))} />
      <Route lazy={lazyDefault(() => import("../pages/DemoExperience"))}>
        <Route path="/demo/dj" element={null} />
        <Route path="/demo/guest" element={null} />
        <Route path="/demo/room/:roomCode" lazy={lazyRoom} />
        <Route path="/demo/room/:roomCode/display" lazy={lazyRoomDisplay} />
        <Route path="/demo/room/:roomCode/ended" lazy={lazyRoomEnded} />
        <Route path="/demo/room/:roomCode/recap" lazy={lazyRoomRecap} />
        <Route path="/demo/:roomCode/tracklist" lazy={lazyTracklist} />
        <Route lazy={lazyAppLayout}>
          <Route path="/demo/room/admin/:roomCode" lazy={lazyRoomAdmin} />
        </Route>
      </Route>

      <Route path="/room/:roomCode" lazy={lazyRoom} />
      <Route path="/room/:roomCode/display" lazy={lazyRoomDisplay} />
      <Route path="/room/:roomCode/ended" lazy={lazyRoomEnded} />
      <Route path="/room/:roomCode/recap" lazy={lazyRoomRecap} />
      <Route path="/join-room" lazy={lazyDefault(() => import("../pages/rooms/JoinRoom"))} />

      <Route path="/room-ended" lazy={lazyRoomEnded} />
      <Route path="/:roomCode/tracklist" lazy={lazyTracklist} />
      <Route path="/:username" lazy={lazyDefault(() => import("../pages/Profile"))} />

      <Route lazy={lazyDefault(() => import("./public-only-route"))}>
        <Route index lazy={lazyDefault(() => import("../pages/Home"))} />
        <Route path="/login" lazy={lazyDefault(() => import("../pages/auth/Login"))} />
        <Route path="/signup" lazy={lazyDefault(() => import("../pages/auth/Signup"))} />
      </Route>

      {/* protected routes */}
      <Route lazy={lazyDefault(() => import("./protected-route"))}>
        <Route path="/username" lazy={lazyDefault(() => import("../pages/auth/CreateUsername"))} />
        <Route path="/settings/flag" lazy={lazyDefault(() => import("../pages/Flag"))} />
        <Route lazy={lazyAppLayout}>
          <Route path="/dashboard" lazy={lazyDefault(() => import("@/pages/Dashboard"))} />
          <Route
            path="/dashboard-test"
            element={<Navigate to="/dashboard" replace />}
          />
          <Route path="/insights" lazy={lazyDefault(() => import("@/pages/Insights"))} />
          <Route path="/usage" lazy={lazyDefault(() => import("@/pages/Usage"))} />
          <Route path="/library" lazy={lazyDefault(() => import("@/pages/Library"))} />
          <Route path="/create-room" lazy={lazyDefault(() => import("../pages/rooms/CreateRoom"))} />
          <Route path="/settings" lazy={lazyDefault(() => import("../pages/auth/Settings"))} />
          <Route path="/not-room-owner" lazy={lazyDefault(() => import("../pages/def/NotRoomOwner"))} />
          <Route path="/room/admin/:roomCode" lazy={lazyRoomAdmin} />
          <Route path="/past-rooms" lazy={lazyDefault(() => import("../pages/rooms/PastRooms"))} />
          <Route path="/tracklists" lazy={lazyDefault(() => import("@/pages/Tracklists"))} />
        </Route>
      </Route>
    </Route>
  )
)
