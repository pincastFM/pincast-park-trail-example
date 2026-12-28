<script setup>
import { computed, ref } from 'vue'
import { Tabletop, createTabletop } from '@pincast/placecard-kit/vue'
import { readLocation, sendReading } from './checkin.js'
import { config, source } from './tabletop.js'

const tabletop = createTabletop(config)
const note = computed(() => {
  if (tabletop.error.value) return tabletop.error.value.message || String(tabletop.error.value)
  if (source.value === 'sample') return 'Sample cards. Run npm run setup to record real collects.'
  if (source.value === 'live') return 'Live from the Pincast API: the cards collected on this phone.'
  return 'Loading the cards.'
})

// The check-in: { kind, text } for the line under the button. kind is busy, found, would or refused.
const busy = ref(false)
const result = ref(null)

async function checkIn() {
  if (busy.value) return
  busy.value = true
  result.value = { kind: 'busy', text: 'Finding where you are.' }
  try {
    const reading = await readLocation()
    // The cards' first answer sets this phone's guest cookie, and a check-in without one is refused. So wait
    // for that answer, or ask again if it got lost.
    if (!tabletop.collection.value) await tabletop.load()
    const answer = await sendReading(reading)
    result.value = { kind: answer.recorded ? 'found' : 'would', text: answer.message }
    if (answer.recorded) await tabletop.load()
  } catch (err) {
    result.value = { kind: 'refused', text: err.message }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <p class="trail-note" :class="{ 'is-error': tabletop.error.value }" role="status">{{ note }}</p>
  <section class="trail-panel" aria-labelledby="trail-title">
    <div class="trail-panel-in">
      <div>
        <h1 id="trail-title" class="trail-title">Hollow Creek Trail</h1>
        <p class="trail-how">At a trail stop? Check in to collect its card.</p>
      </div>
      <button class="trail-btn" type="button" :disabled="busy" @click="checkIn">
        {{ busy ? 'Checking in' : 'Check in here' }}
      </button>
      <p v-if="result" class="trail-msg" :class="`is-${result.kind}`" role="status">{{ result.text }}</p>
    </div>
  </section>
  <Tabletop :tabletop="tabletop" />
</template>
