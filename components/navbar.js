export default () => ({
  props: {
    page: { type: 'string', default: 'Home' },
    navid: { type: 'string', default: '' },
  },
  state: { menuOpen: false },
  actions: {
    toggleMenu() {
      this.menuOpen = !this.menuOpen;
    },
    closeMenuOnEscape(event) {
      if (event.key !== 'Escape' || !this.menuOpen || event.target.closest('.profile-menu')) return;
      const toggle = this.$refs.menuToggle;
      if (!toggle?.getClientRects().length) return;
      this.menuOpen = false;
      toggle.focus();
    },
  },
});
