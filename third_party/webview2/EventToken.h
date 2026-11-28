#ifndef LIMINAL_WEBVIEW2_EVENT_TOKEN_H
#define LIMINAL_WEBVIEW2_EVENT_TOKEN_H
#include <stdint.h>
/* Windows SDK's ABI-compatible EventRegistrationToken for MinGW builds. */
typedef struct EventRegistrationToken { int64_t value; } EventRegistrationToken;
#endif
