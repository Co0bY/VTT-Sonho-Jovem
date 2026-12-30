<template>
  <q-layout view="hHh lpR fFf">
    <q-page-container>
      <router-view :key="$route.path" />
    </q-page-container>
  </q-layout>
</template>

<style src="./styles.css"></style>
<style src="./controls.css"></style>
