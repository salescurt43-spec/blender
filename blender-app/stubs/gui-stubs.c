/* Link-only stubs for GUI-only libraries (X input/fixes, GLX, xkbcommon).
   Headless Cycles CPU rendering never calls these; they exist so the
   dynamically-linked Blender engine can load on this displayless host. */
#define STUB(name) void name(void) {}
STUB(_XiGetDevicePresenceNotifyEvent)
STUB(XCloseDevice) STUB(XFreeDeviceList) STUB(XFreeDeviceState)
STUB(XGetExtensionVersion) STUB(XListInputDevices) STUB(XOpenDevice)
STUB(XQueryDeviceState) STUB(XSelectExtensionEvent)
STUB(XFixesHideCursor) STUB(XFixesShowCursor)
STUB(glFinish) STUB(glXChooseFBConfig) STUB(glXCreateContext)
STUB(glXCreateNewContext) STUB(glXCreateWindow) STUB(glXDestroyContext)
STUB(glXGetCurrentContext) STUB(glXGetCurrentDisplay) STUB(glXGetCurrentDrawable)
STUB(glXGetProcAddress) STUB(glXGetProcAddressARB) STUB(glXGetVisualFromFBConfig)
STUB(glXMakeContextCurrent) STUB(glXMakeCurrent) STUB(glXQueryContext) STUB(glXSwapBuffers)
STUB(xkb_compose_state_feed) STUB(xkb_compose_state_get_status)
STUB(xkb_compose_state_get_utf8) STUB(xkb_compose_state_new)
STUB(xkb_compose_state_reset) STUB(xkb_compose_state_unref)
STUB(xkb_compose_table_new_from_locale) STUB(xkb_compose_table_unref)
STUB(xkb_context_new) STUB(xkb_context_unref) STUB(xkb_keymap_key_repeats)
STUB(xkb_keymap_mod_get_index) STUB(xkb_keymap_new_from_string)
STUB(xkb_keymap_unref) STUB(xkb_state_get_keymap) STUB(xkb_state_key_get_one_sym)
STUB(xkb_state_key_get_utf8) STUB(xkb_state_new) STUB(xkb_state_serialize_mods)
STUB(xkb_state_unref) STUB(xkb_state_update_mask)
