import type { ReactElement, ReactNode } from "react"
import { toast as sonnerToast, type ExternalToast } from "sonner"

import { hasToastDescriptionsFeature } from "@/lib/feature-flags"

export type ToastTitle = (() => ReactNode) | ReactNode

export type AppToastOptions = ExternalToast & {
  /**
   * When true, `description` (and optional `flaggedTitle`) are ONLY shown when
   * the `toastDescriptions` feature flag is enabled. When the flag is off, the
   * toast renders with its legacy behavior (no description / original title).
   */
  flagGatedDescription?: boolean
  /** Optional improved heading shown when `toastDescriptions` is enabled. */
  flaggedTitle?: ReactNode
  /** Optional improved description shown when `toastDescriptions` is enabled. */
  flaggedDescription?: ReactNode
}

export function resolveToastOptions(
  options?: AppToastOptions,
  flagEnabled: boolean = hasToastDescriptionsFeature()
): ExternalToast | undefined {
  if (!options) return undefined

  const nextOptions: ExternalToast = { ...options }
  delete (nextOptions as AppToastOptions).flagGatedDescription
  delete (nextOptions as AppToastOptions).flaggedTitle
  delete (nextOptions as AppToastOptions).flaggedDescription
  delete nextOptions.description

  if (flagEnabled) {
    const resolvedDescription =
      options.flaggedDescription !== undefined
        ? options.flaggedDescription
        : options.description
    if (resolvedDescription !== undefined) {
      nextOptions.description = resolvedDescription
    }
  } else if (!options.flagGatedDescription && options.description !== undefined) {
    nextOptions.description = options.description
  }

  return Object.keys(nextOptions).length > 0 ? nextOptions : undefined
}

export function resolveToastArgs(
  message: ToastTitle,
  options?: AppToastOptions,
  flagEnabled: boolean = hasToastDescriptionsFeature()
): [ToastTitle, ExternalToast | undefined] {
  if (!options) {
    return [message, undefined]
  }

  const resolvedTitle =
    flagEnabled && options.flaggedTitle !== undefined
      ? options.flaggedTitle
      : message
  const resolvedOptions = resolveToastOptions(options, flagEnabled)

  return [resolvedTitle, resolvedOptions]
}

type ToastMethod = (
  message: ToastTitle,
  options?: AppToastOptions
) => string | number

export type AppToast = ToastMethod & {
  success: ToastMethod
  error: ToastMethod
  info: ToastMethod
  warning: ToastMethod
  message: ToastMethod
  loading: ToastMethod
  custom: (
    jsx: (id: number | string) => ReactElement,
    options?: AppToastOptions
  ) => string | number
  promise: typeof sonnerToast.promise
  dismiss: typeof sonnerToast.dismiss
  getHistory: typeof sonnerToast.getHistory
  getToasts: typeof sonnerToast.getToasts
}

function invokeSonner(
  fn: (message: ToastTitle, data?: ExternalToast) => string | number,
  message: ToastTitle,
  options?: AppToastOptions
): string | number {
  const [resolvedTitle, resolvedOptions] = resolveToastArgs(message, options)
  return resolvedOptions !== undefined
    ? fn(resolvedTitle, resolvedOptions)
    : fn(resolvedTitle)
}

export function createAppToast(
  driver: typeof sonnerToast = sonnerToast
): AppToast {
  const appToast = ((message: ToastTitle, options?: AppToastOptions) =>
    invokeSonner(driver, message, options)) as AppToast

  appToast.success = (message, options) =>
    invokeSonner(driver.success, message, options)
  appToast.error = (message, options) =>
    invokeSonner(driver.error, message, options)
  appToast.info = (message, options) =>
    invokeSonner(driver.info, message, options)
  appToast.warning = (message, options) =>
    invokeSonner(driver.warning, message, options)
  appToast.message = (message, options) =>
    invokeSonner(driver.message, message, options)
  appToast.loading = (message, options) =>
    invokeSonner(driver.loading, message, options)
  appToast.custom = (jsx, options) => {
    const resolvedOptions = resolveToastOptions(options)
    return resolvedOptions !== undefined
      ? driver.custom(jsx, resolvedOptions)
      : driver.custom(jsx)
  }
  appToast.promise = ((...args: Parameters<typeof sonnerToast.promise>) =>
    driver.promise(...args)) as typeof sonnerToast.promise
  appToast.dismiss = (id) => driver.dismiss(id)
  appToast.getHistory = () => driver.getHistory()
  appToast.getToasts = () => driver.getToasts()

  return appToast
}

export const toast: AppToast = createAppToast()
