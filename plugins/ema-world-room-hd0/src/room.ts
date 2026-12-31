export type RoomChoices = {
  readonly sharing: boolean
  readonly listening: boolean
  readonly busy: boolean
  readonly actions: readonly string[]
  readonly activity?: string
  readonly weather?: string
}

export type RoomPage = RoomChoices & { readonly revision: number }

// Only the World can establish proximity and the actual adjacent seat.
export type RoomPlace =
  | { readonly kind: 'same' | 'near' }
  | { readonly kind: 'adjacent'; readonly seat: string }

export type RoomPart =
  | { readonly kind: 'say'; readonly text: string }
  | { readonly kind: 'act'; readonly action: string }

export type RoomCall = { readonly id: string; readonly text: string }

export type RoomDelivery = RoomPart & {
  readonly id: string
  readonly revision: number
  readonly replyTo?: string
}

export type RoomReport = { readonly id: string; readonly shown: boolean }

function visible({ sharing, listening, busy, actions, activity }: RoomChoices): RoomChoices {
  return {
    sharing, listening, busy, actions: [...actions],
    ...(sharing && activity !== undefined && { activity }),
  }
}

function seat(place?: RoomPlace) {
  return place?.kind === 'adjacent' ? place.seat : undefined
}

export function createRoomPage() {
  let revision = 0
  let call: RoomCall | undefined
  let listening: number | undefined
  let position: RoomPlace | undefined
  let actions = new Map<string, number>()

  function endCall(id: string) {
    if (call?.id === id) call = undefined
  }

  return {
    call(value: RoomCall) { call = value },
    endCall,
    update(choices: RoomChoices, place?: RoomPlace, moved = false): RoomPage {
      revision++
      listening = choices.listening && !choices.busy ? listening ?? revision : undefined
      if (moved || seat(place) !== seat(position)) actions.clear()
      position = place
      const next = new Map<string, number>()
      if (!choices.busy && place?.kind !== 'same') {
        for (const action of choices.actions) next.set(action, actions.get(action) ?? revision)
      }
      actions = next
      return { ...visible(choices), revision }
    },
    // The original page alone knows about edits not yet delivered to the host.
    allows(delivery: RoomDelivery) {
      if (delivery.replyTo !== undefined) {
        return delivery.kind === 'say' && call?.id === delivery.replyTo
      }
      const since = delivery.kind === 'say' ? listening : actions.get(delivery.action)
      return since !== undefined && since <= delivery.revision && delivery.revision <= revision
    },
    report(delivery: RoomDelivery, shown: boolean): RoomReport {
      if (delivery.replyTo !== undefined) endCall(delivery.replyTo)
      return { id: delivery.id, shown }
    },
    leave() {
      call = undefined
      listening = undefined
      actions.clear()
    },
  }
}
