import { useEffect, useRef, useState } from 'react'
import { getToken, type LiveFrame } from './api'

/**
 * Subscribe to the live inference stream.
 *
 * The scenario is sent over the *existing* socket rather than reconnecting, so
 * switching operating states does not drop a frame or re-run the WebSocket
 * handshake. Reconnection backs off so a server restart during development does
 * not turn into a tight reconnect loop.
 */
export function useLive(scenario: string) {
  const [frame, setFrame] = useState<LiveFrame | null>(null)
  const [connected, setConnected] = useState(false)
  const [paused, setPaused] = useState(false)
  const ws = useRef<WebSocket | null>(null)
  const pausedRef = useRef(paused)
  const scenarioRef = useRef(scenario)
  pausedRef.current = paused

  useEffect(() => {
    let closed = false
    let retry = 0
    let timer: number | undefined

    function connect() {
      const token = getToken()
      if (!token) {
        timer = window.setTimeout(connect, 400)
        return
      }
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      const url = `${proto}://${location.host}/api/ws/live?token=${encodeURIComponent(token)}&scenario=${scenarioRef.current}`
      const socket = new WebSocket(url)
      ws.current = socket

      socket.onopen = () => {
        setConnected(true)
        retry = 0
      }
      socket.onmessage = (e) => {
        // Frames keep arriving while paused; they are simply not rendered, so
        // resuming shows current state rather than a stale frame.
        if (!pausedRef.current) setFrame(JSON.parse(e.data))
      }
      socket.onclose = () => {
        setConnected(false)
        if (closed) return
        retry = Math.min(retry + 1, 6)
        timer = window.setTimeout(connect, 400 * retry)
      }
      socket.onerror = () => socket.close()
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws.current?.close()
    }
  }, [])

  useEffect(() => {
    scenarioRef.current = scenario
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ scenario }))
    }
  }, [scenario])

  return { frame, connected, paused, setPaused }
}

/** Rolling per-gas history for sparklines, keyed by gas. */
export function useHistory(frame: LiveFrame | null, depth = 60) {
  const [history, setHistory] = useState<Record<string, number[]>>({})
  useEffect(() => {
    if (!frame) return
    setHistory((prev) => {
      const next: Record<string, number[]> = { ...prev }
      for (const g of frame.gases) {
        const arr = [...(next[g.gas] ?? []), g.ppm]
        next[g.gas] = arr.length > depth ? arr.slice(-depth) : arr
      }
      return next
    })
  }, [frame, depth])
  return history
}
