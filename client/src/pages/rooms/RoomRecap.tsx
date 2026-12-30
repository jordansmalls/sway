import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import axios from "axios"
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pause,
  Play,
  Radio,
  X,
} from "lucide-react"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import { toast } from "@/lib/toast"

import { getApiErrorMessage } from "@/api/client"
import { useRoomRecapQuery } from "@/api/rooms"
import { useCurrentUser } from "@/api/users"
import { useDemoSession } from "@/components/demo/demo-context"
import { RecapSlideView } from "@/components/recap/RecapSlides"
import {
  buildRecapSlides,
  getRecapSlideSurface,
  getRecapTheme,
  isTeaserSlide,
} from "@/components/recap/recap-themes"
import "@/components/recap/recap.css"
import { SwayLogo } from "@/components/sway-logo"
import { roomExperiencePath } from "@/lib/demo-session"
import { hasRecapShareCardFeature } from "@/lib/feature-flags"
import {
  renderRecapShareCardPng,
  shareOrDownloadRecapCard,
} from "@/lib/recap-card-canvas"

const SLIDE_DURATION_MS = 6000
const TEASER_SLIDE_DURATION_MS = 3600
const HOLD_THRESHOLD_MS = 180
const SWIPE_THRESHOLD_PX = 45
const TAP_MOVEMENT_LIMIT_PX = 16

type RoomRecapLocationState = {
  isDj?: boolean
}

type PointerGesture = {
  pointerId: number
  startX: number
  startY: number
  didHold: boolean
  movedTooMuch: boolean
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('[data-recap-interactive="true"], a, button, input, select')
  )
}

export default function RoomRecap() {
  const navigate = useNavigate()
  const location = useLocation()
  const { roomCode: routeRoomCode } = useParams<{ roomCode: string }>()
  const demo = useDemoSession()
  const locationState = location.state as RoomRecapLocationState | null
  const resolvedRoomCode = (routeRoomCode ?? "").toUpperCase()

  const recapQuery = useRoomRecapQuery(resolvedRoomCode)
  const currentUser = useCurrentUser()

  const recap = recapQuery.data?.recap
  const showShareCard = hasRecapShareCardFeature(currentUser)

  // In demo mode, /users/me returns the synthetic demo DJ for both guest and DJ tokens,
  // so only trust explicit locationState.isDj in demo mode.
  const viewerIsDj = demo
    ? Boolean(locationState?.isDj)
    : Boolean(
        locationState?.isDj ||
          (currentUser?._id &&
            recap?.roomCreatorId &&
            currentUser._id === recap.roomCreatorId)
      )

  const slides = useMemo(
    () => (recap ? buildRecapSlides(recap) : []),
    [recap]
  )

  const [currentIndex, setCurrentIndex] = useState(0)
  const [progress, setProgress] = useState(0)
  const [isPausedByUser, setIsPausedByUser] = useState(false)
  const [isHeld, setIsHeld] = useState(false)
  const [isExportingCard, setIsExportingCard] = useState(false)

  const elapsedRef = useRef(0)
  const lastTickRef = useRef<number | null>(null)
  const gestureRef = useRef<PointerGesture | null>(null)
  const holdTimerRef = useRef<number | null>(null)
  const exportingCardRef = useRef(false)

  const activeIndex =
    slides.length > 0 ? Math.min(currentIndex, slides.length - 1) : 0
  const activeSlideId = slides[activeIndex] ?? null
  const isFinalSlide = slides.length > 0 && activeIndex === slides.length - 1
  const isPaused = isPausedByUser || isHeld
  const slideDurationMs =
    activeSlideId && isTeaserSlide(activeSlideId)
      ? TEASER_SLIDE_DURATION_MS
      : SLIDE_DURATION_MS

  const theme = getRecapTheme(recap?.themeVariant)
  const slideSurface = activeSlideId
    ? getRecapSlideSurface(activeSlideId, theme)
    : null

  // Preload the current and upcoming 2 slide backgrounds so transitions never flicker
  useEffect(() => {
    if (!recap || slides.length === 0) return
    const upcoming = slides.slice(activeIndex, activeIndex + 3)
    for (const slideId of upcoming) {
      const url = getRecapSlideSurface(slideId, theme).backgroundAssetUrl
      if (!url) continue
      const img = new Image()
      img.src = url
    }
  }, [activeIndex, recap, slides, theme])

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      clearHoldTimer()
    }
  }, [clearHoldTimer])

  const jumpToSlide = useCallback(
    (nextIndex: number) => {
      if (slides.length === 0) return
      const clamped = Math.max(0, Math.min(nextIndex, slides.length - 1))
      elapsedRef.current = 0
      lastTickRef.current = null
      setProgress(0)
      setCurrentIndex(clamped)
    },
    [slides.length]
  )

  const goPrev = useCallback(() => {
    if (slides.length === 0) return
    if (activeIndex > 0) {
      jumpToSlide(activeIndex - 1)
    } else {
      elapsedRef.current = 0
      lastTickRef.current = null
      setProgress(0)
    }
  }, [activeIndex, jumpToSlide, slides.length])

  const goNext = useCallback(() => {
    if (slides.length === 0) return
    if (activeIndex < slides.length - 1) {
      jumpToSlide(activeIndex + 1)
    }
  }, [activeIndex, jumpToSlide, slides.length])

  const handleReplay = useCallback(() => {
    setIsPausedByUser(false)
    setIsHeld(false)
    jumpToSlide(0)
  }, [jumpToSlide])

  const handleSaveShareCard = useCallback(async () => {
    if (!recap || exportingCardRef.current) return
    exportingCardRef.current = true
    setIsExportingCard(true)

    try {
      const blob = await renderRecapShareCardPng(recap, theme)
      const safeCode =
        (recap.roomCode || "room")
          .toLowerCase()
          .replace(/[^a-z0-9_-]/g, "") || "room"
      const outcome = await shareOrDownloadRecapCard(
        blob,
        `sway-recap-${safeCode}.png`,
        {
          title: `${recap.roomName} — Sway Recap`,
          text: `Check out the recap from ${recap.roomName} on Sway.`,
        }
      )

      if (outcome === "shared") {
        toast.success("Recap card shared", {
          flaggedTitle: "You Shared Your Room!",
          description: `Your 9:16 recap card for ${recap.roomName} was shared.`,
          flaggedDescription:
            "We're glad you enjoyed your room and thanks for sharing Sway.",
          flagGatedDescription: true,
        })
      } else if (outcome === "downloaded") {
        toast.success("Recap card saved", {
          flaggedTitle: "Recap Saved.",
          description: `Downloaded your 9:16 recap card for ${recap.roomName}.`,
          flaggedDescription: `You have successfully downloaded your recap card for ${recap.roomName}.`,
          flagGatedDescription: true,
        })
      }
    } catch (err) {
      toast.error("Couldn't save recap card", {
        flaggedTitle: "Oops! Couldn't save recap card.",
        description:
          err instanceof Error
            ? err.message
            : "Something went wrong while generating your recap card.",
        flaggedDescription:
          err instanceof Error
            ? err.message
            : "Something went wrong while generating your recap card, please try again.",
      })
    } finally {
      exportingCardRef.current = false
      setIsExportingCard(false)
    }
  }, [recap, theme])

  const handleClose = useCallback(() => {
    if (!resolvedRoomCode) {
      navigate(demo ? "/demo" : "/")
      return
    }
    navigate(roomExperiencePath(`/room/${resolvedRoomCode}/ended`), {
      state: {
        isDj: viewerIsDj,
        roomName: recap?.roomName,
        djUsername: recap?.djUsername,
      },
    })
  }, [demo, navigate, recap?.djUsername, recap?.roomName, resolvedRoomCode, viewerIsDj])

  const tracklistPath = resolvedRoomCode
    ? roomExperiencePath(`/${resolvedRoomCode}/tracklist`)
    : demo
      ? "/demo"
      : "/"
  const dashboardPath = demo ? "/demo" : "/dashboard"

  // Auto-advance timer via requestAnimationFrame; fills to 100% and stops on final Summary slide
  useEffect(() => {
    if (!recap || slides.length === 0 || isPaused) {
      lastTickRef.current = null
      return
    }

    if (isFinalSlide && elapsedRef.current >= slideDurationMs) {
      return
    }

    let rafId = 0

    const tick = (now: number) => {
      if (lastTickRef.current === null) {
        lastTickRef.current = now
      }
      const delta = Math.min(now - lastTickRef.current, 100)
      lastTickRef.current = now
      elapsedRef.current = Math.min(
        slideDurationMs,
        elapsedRef.current + delta
      )

      const ratio = elapsedRef.current / slideDurationMs
      setProgress(ratio)

      if (elapsedRef.current >= slideDurationMs) {
        if (isFinalSlide) {
          lastTickRef.current = null
          return
        }
        elapsedRef.current = 0
        lastTickRef.current = null
        setProgress(0)
        setCurrentIndex((prev) => Math.min(prev + 1, slides.length - 1))
        return
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)

    return () => {
      window.cancelAnimationFrame(rafId)
      lastTickRef.current = null
    }
  }, [activeIndex, isFinalSlide, isPaused, recap, slideDurationMs, slides.length])

  // Keyboard navigation
  useEffect(() => {
    if (!recap) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return

      if (event.key === "ArrowLeft") {
        event.preventDefault()
        goPrev()
        return
      }
      if (event.key === "ArrowRight") {
        event.preventDefault()
        goNext()
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        handleClose()
        return
      }
      if (event.code === "Space" || event.key === " ") {
        if (isInteractiveTarget(event.target)) return
        event.preventDefault()
        setIsPausedByUser((prev) => !prev)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [goNext, goPrev, handleClose, recap])

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return
    if (isInteractiveTarget(event.target)) return

    clearHoldTimer()
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      didHold: false,
      movedTooMuch: false,
    }

    holdTimerRef.current = window.setTimeout(() => {
      if (gestureRef.current && !gestureRef.current.movedTooMuch) {
        gestureRef.current.didHold = true
        setIsHeld(true)
      }
    }, HOLD_THRESHOLD_MS)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return

    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    if (Math.hypot(dx, dy) > 12 && !gesture.didHold) {
      gesture.movedTooMuch = true
      clearHoldTimer()
    }
  }

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return

    clearHoldTimer()
    gestureRef.current = null

    if (gesture.didHold) {
      setIsHeld(false)
      return
    }

    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY

    if (Math.abs(dx) >= SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        goNext()
      } else {
        goPrev()
      }
      return
    }

    if (Math.hypot(dx, dy) <= TAP_MOVEMENT_LIMIT_PX) {
      const rect = event.currentTarget.getBoundingClientRect()
      const relativeX = (event.clientX - rect.left) / Math.max(rect.width, 1)
      if (relativeX < 0.3) {
        goPrev()
      } else {
        goNext()
      }
    }
  }

  const cancelPointerGesture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (
      event.type === "pointerleave" &&
      event.pointerType !== "mouse"
    ) {
      return
    }
    const gesture = gestureRef.current
    if (!gesture) return
    clearHoldTimer()
    gestureRef.current = null
    if (gesture.didHold) {
      setIsHeld(false)
    }
  }

  const stageHeightClass = demo ? "h-full min-h-0" : "h-dvh"
  const cardDesktopHeightClass = demo
    ? "sm:h-[min(calc(100%-1.5rem),820px)]"
    : "sm:h-[min(90dvh,820px)]"

  // Loading state
  if (resolvedRoomCode && recapQuery.isLoading) {
    return (
      <main
        className={`recap-root flex ${stageHeightClass} w-full items-center justify-center bg-zinc-950 text-zinc-100 sm:p-4`}
      >
        <div
          className={`flex h-full w-full flex-col items-center justify-center gap-4 bg-[#19191B] px-8 text-center sm:max-w-[420px] ${cardDesktopHeightClass} sm:rounded-[28px] sm:shadow-2xl sm:ring-1 sm:ring-white/10`}
        >
          <div className="flex size-14 items-center justify-center rounded-2xl bg-white/10">
            <Loader2 className="size-7 animate-spin text-[#E8C626]" />
          </div>
          <div>
            <h1 className="recap-display text-2xl font-black text-white">
              Building your recap...
            </h1>
            <p className="mt-1.5 text-sm font-normal text-zinc-400">
              Pulling together tonight&apos;s top tracks and highlights.
            </p>
          </div>
        </div>
      </main>
    )
  }

  // Error / 409 Still Live / 404 states
  if (
    !resolvedRoomCode ||
    recapQuery.isError ||
    !recap ||
    !activeSlideId ||
    !slideSurface
  ) {
    const status = axios.isAxiosError(recapQuery.error)
      ? recapQuery.error.response?.status
      : undefined
    const isStillLive = status === 409
    const isNotFound = !resolvedRoomCode || status === 404
    const liveRoomPath = resolvedRoomCode
      ? roomExperiencePath(
          viewerIsDj
            ? `/room/admin/${resolvedRoomCode}`
            : `/room/${resolvedRoomCode}`
        )
      : demo
        ? "/demo"
        : "/"

    return (
      <main
        className={`recap-root flex ${stageHeightClass} w-full items-center justify-center bg-zinc-950 text-zinc-100 sm:p-4`}
      >
        <div
          className={`flex h-full w-full flex-col items-center justify-between bg-[#19191B] px-7 py-8 text-center sm:max-w-[420px] ${cardDesktopHeightClass} sm:rounded-[28px] sm:shadow-2xl sm:ring-1 sm:ring-white/10`}
        >
          <div className="recap-logo-on-dark pt-2">
            <SwayLogo className="h-6" />
          </div>

          <div className="flex flex-col items-center">
            <div
              className="flex size-14 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: isStillLive
                  ? "rgba(165, 232, 44, 0.16)"
                  : "rgba(255, 84, 54, 0.16)",
                color: isStillLive ? "#A5E82C" : "#FF5436",
              }}
            >
              {isStillLive ? (
                <Radio className="size-7" />
              ) : (
                <X className="size-7" />
              )}
            </div>

            <h1 className="recap-display mt-5 text-[30px] font-black leading-[1.02] text-white">
              {isStillLive
                ? "This room is still live."
                : isNotFound
                  ? "Recap not found."
                  : "Couldn't load this recap."}
            </h1>

            <p className="mt-3 max-w-[290px] text-sm font-normal leading-relaxed text-zinc-400">
              {isStillLive
                ? "Your room recap unlocks automatically as soon as the DJ ends the set."
                : isNotFound
                  ? "We couldn't find a recap for this room code."
                  : getApiErrorMessage(
                      recapQuery.error,
                      "Something went wrong while loading this recap."
                    )}
            </p>
          </div>

          <div className="flex w-full flex-col gap-2.5">
            {isStillLive ? (
              <Link
                to={liveRoomPath}
                className="flex h-12 w-full items-center justify-center rounded-xl bg-[#A5E82C] px-4 text-sm font-semibold text-[#141414] transition-opacity hover:opacity-90"
              >
                Return to room
              </Link>
            ) : (
              <>
                {!isNotFound && (
                  <button
                    type="button"
                    onClick={() => recapQuery.refetch()}
                    className="flex h-12 w-full cursor-pointer items-center justify-center rounded-xl bg-[#E8C626] px-4 text-sm font-semibold text-[#141414] transition-opacity hover:opacity-90"
                  >
                    Try again
                  </button>
                )}
                <Link
                  to={demo ? "/demo" : "/"}
                  className="flex h-12 w-full items-center justify-center rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10"
                >
                  {demo ? "Back to Demo" : "Back to Home"}
                </Link>
              </>
            )}
          </div>
        </div>
      </main>
    )
  }

  return (
    <main
      className={`recap-root relative flex ${stageHeightClass} w-full items-center justify-center overflow-hidden bg-zinc-950 sm:p-4`}
    >
      {/* Desktop previous chevron */}
      <button
        type="button"
        onClick={goPrev}
        disabled={activeIndex === 0}
        aria-label="Previous slide"
        className="mr-5 hidden size-11 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-all hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-25 sm:flex"
      >
        <ChevronLeft className="size-5" />
      </button>

      {/* Mobile-first story frame */}
      <section
        aria-label={`${recap.roomName} Recap`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={cancelPointerGesture}
        onPointerLeave={cancelPointerGesture}
        className={`recap-story-surface relative flex h-full w-full flex-col overflow-hidden sm:max-w-[420px] ${cardDesktopHeightClass} sm:rounded-[28px] sm:shadow-2xl sm:ring-1 sm:ring-white/10`}
        style={{
          backgroundColor: slideSurface.backgroundColor,
          backgroundImage: slideSurface.backgroundImage,
          color: slideSurface.ink,
        }}
      >
        {/* Per-slide background artwork + contrast scrim */}
        {slideSurface.backgroundAssetUrl && (
          <div
            key={`bg-${activeSlideId}`}
            aria-hidden="true"
            className="recap-bg-enter pointer-events-none absolute inset-0 z-0 bg-no-repeat"
            style={{
              backgroundImage: `url("${slideSurface.backgroundAssetUrl}")`,
              backgroundPosition: slideSurface.backgroundPosition ?? "center",
              backgroundSize: slideSurface.backgroundSize ?? "cover",
            }}
          />
        )}
        {slideSurface.backgroundOverlay && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0"
            style={{ backgroundImage: slideSurface.backgroundOverlay }}
          />
        )}

        {/* Top segmented progress bars */}
        <div
          className="pointer-events-none z-20 flex shrink-0 gap-1.5 px-3.5 pt-3"
          aria-hidden="true"
        >
          {slides.map((slideId, idx) => {
            const fillRatio =
              idx < activeIndex ? 1 : idx === activeIndex ? progress : 0

            return (
              <div
                key={slideId}
                className="h-[3px] flex-1 overflow-hidden rounded-full"
                style={{ backgroundColor: slideSurface.progressTrack }}
              >
                <div
                  className="h-full w-full origin-left rounded-full"
                  style={{
                    backgroundColor: slideSurface.progressFill,
                    transform: `scaleX(${fillRatio})`,
                  }}
                />
              </div>
            )
          })}
        </div>

        {/* Top header overlay: clean SwayLogo + Pause/Play + Close */}
        <header className="z-20 flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3">
          <div
            className={
              slideSurface.isDark ? "recap-logo-on-dark" : "recap-logo-on-light"
            }
          >
            <SwayLogo className="h-[22px]" />
          </div>

          <div
            className="flex shrink-0 items-center gap-1.5"
            data-recap-interactive="true"
          >
            <button
              type="button"
              onClick={() => setIsPausedByUser((prev) => !prev)}
              data-recap-interactive="true"
              aria-label={isPaused ? "Play recap" : "Pause recap"}
              aria-pressed={isPaused}
              className="flex size-8 cursor-pointer items-center justify-center rounded-full border transition-opacity hover:opacity-80"
              style={{
                backgroundColor: slideSurface.controlBg,
                borderColor: slideSurface.controlBorder,
                color: slideSurface.ink,
              }}
            >
              {isPaused ? (
                <Play className="size-3.5 fill-current" />
              ) : (
                <Pause className="size-3.5 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={handleClose}
              data-recap-interactive="true"
              aria-label="Close recap"
              className="flex size-8 cursor-pointer items-center justify-center rounded-full border transition-opacity hover:opacity-80"
              style={{
                backgroundColor: slideSurface.controlBg,
                borderColor: slideSurface.controlBorder,
                color: slideSurface.ink,
              }}
            >
              <X className="size-4" strokeWidth={2.5} />
            </button>
          </div>
        </header>

        {/* Slide viewport keyed by slideId for crisp CSS entrance animations */}
        <div
          key={activeSlideId}
          className="recap-slide-enter recap-scroll-hidden relative z-10 min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-1"
        >
          <RecapSlideView
            slideId={activeSlideId}
            recap={recap}
            theme={theme}
            surface={slideSurface}
            viewerIsDj={viewerIsDj}
            tracklistPath={tracklistPath}
            dashboardPath={dashboardPath}
            onReplay={handleReplay}
            showShareCard={showShareCard}
            onSaveShareCard={handleSaveShareCard}
            isExportingCard={isExportingCard}
          />
        </div>
      </section>

      {/* Desktop next chevron */}
      <button
        type="button"
        onClick={goNext}
        disabled={isFinalSlide}
        aria-label="Next slide"
        className="ml-5 hidden size-11 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-all hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-25 sm:flex"
      >
        <ChevronRight className="size-5" />
      </button>
    </main>
  )
}
