<template>
  <svg
    v-if="name === 'overview'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <rect x="3" y="3" width="7" height="7" rx="1" />
    <rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <rect x="14" y="14" width="7" height="7" rx="1" />
  </svg>

  <svg
    v-else-if="name === 'building'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <path d="M3 21h18M5 21V5l7-3 7 3v16M9 8h1m4 0h1M9 12h1m4 0h1M10 21v-5h4v5" />
  </svg>

  <svg
    v-else-if="name === 'graduation'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <path d="m2 9 10-5 10 5-10 5L2 9Z" />
    <path d="M6 11v5c3.5 3 8.5 3 12 0v-5M22 9v6" />
  </svg>

  <svg
    v-else-if="name === 'school'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <path d="M3 21V8l9-5 9 5v13M2 21h20M8 21v-6h8v6M7 10h.01M12 10h.01M17 10h.01" />
  </svg>

  <svg
    v-else-if="name === 'users'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <circle cx="9" cy="8" r="4" />
    <path d="M3 21v-2a6 6 0 0 1 12 0v2" />
    <path d="M16 4a4 4 0 0 1 0 8" />
    <path d="M17 15a6 6 0 0 1 4 6" />
  </svg>

  <svg
    v-else-if="name === 'classes'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <rect x="3" y="4" width="18" height="14" rx="2" />
    <path d="M8 22h8" />
    <path d="M12 18v4" />
  </svg>

  <svg
    v-else-if="name === 'roles'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" />
    <path d="M9 12l2 2 4-4" />
  </svg>

  <svg
    v-else-if="name === 'logout'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <path d="M10 17l5-5-5-5" />
    <path d="M15 12H3" />
    <path d="M15 3h5v18h-5" />
  </svg>

  <svg
    v-else-if="name === 'menu'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
  >
    <path d="M4 6h16" />
    <path d="M4 12h16" />
    <path d="M4 18h16" />
  </svg>
</template>

<script>
export default {
  props: {
    name: {
      type: String,
      required: true,
    },
  },
}
</script>

<style scoped>
svg {
  width: 20px;
  height: 20px;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
