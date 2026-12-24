<script setup>
import { useRoute } from 'vitepress'

const route = useRoute()
</script>

<button @click="route.component = null">Clear page</button>
