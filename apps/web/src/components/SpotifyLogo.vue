<script setup lang="ts">
import black from '../assets/spotify/Full_Logo_Black_RGB.svg'
import white from '../assets/spotify/Full_Logo_White_RGB.svg'
</script>

<!--
  Spotify's full logo, black on light and white on dark; only the one shown is read out. Its
  guidelines: never under 70px wide, nor recoloured or stretched. Whoever places it leaves around it
  half its height (10px: `gap-3` or more), and keeps it out of sentences, buttons and rows.
-->
<template>
  <span class="block w-18 shrink-0" data-spotify-logo>
    <img :src="black" alt="Spotify" width="823" height="225" class="block h-auto w-full dark:hidden" />
    <img :src="white" alt="Spotify" width="823" height="225" class="hidden h-auto w-full dark:block" />
  </span>
</template>
