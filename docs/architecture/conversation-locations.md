# Conversation execution locations

Desktop is a navigator over independently owned Assistant Hosts. Selecting a
conversation selects its owning Client; it never changes the execution location
of that conversation. A model provider is not an execution location.

## Ownership

The Desktop Main connection owner retains one controller per connected server.
Each controller has a distinct generation used by actions, uploads, resources and
events. Connecting another server does not retire earlier controllers. Explicit
disconnection, profile replacement/removal and shutdown retire their handles,
abort pending uploads and revoke resource deliveries. Retiring a connection does
not cancel or undo durable work already admitted by its Host.

The preload relay buffers events by connection generation. A listener for one
server cannot consume another server's initialization gap. Overflow requests a
canonical refresh instead of replaying incomplete deltas.

The Renderer directory owns clients, bounded conversation snapshots, draft stores
and a navigation index. Session and group references include the location key;
raw IDs are passed only to the Client that owns them. Navigation is serialized
per connection and stale navigation completions cannot replace the latest route.
The composer is locked while a navigation request is pending. Only the visible
conversation mounts an Assistant view; background connections refresh their
indexes on invalidation, never per token or on a polling interval. Initial
connections are opened with bounded concurrency.

Navigation within one Client keeps the mounted shell and adopts the selected
snapshot before unlocking input. Only a different location or connection
generation replaces the view. This preserves existing workflow result navigation
and avoids rebuilding the interface on every conversation selection.

## Interface

- New conversations expose an execution-location selector above the composer.
  Global New uses the last explicitly selected creation location. Opening a
  history item does not change this preference.
  If that location is unavailable, the failure notice offers the creation
  selector so another location can be chosen explicitly; no local fallback is
  selected behind the user's back.
- Existing conversations replace the selector with a location identity in the
  topbar. No ordinary selector migrates a conversation between Hosts.
- Recent conversations and connected groups are aggregated; remote entries show
  their server name. Search matches conversation titles and server names.
  Rename/archive actions retain the row's owning Client and revision.
- Connections are a peer Settings section, rendered with the same navigation row
  and selected state as Models and Appearance. Its content occupies the Settings
  content column; there is no separate connection-management modal. The creation
  menu links directly to that same section. Pending writes fence Settings back,
  Escape and section changes; inner editors consume Escape before the page.
- Models, attachments, permissions and file operations remain scoped to the
  owning Host. Drafts and side-query drafts are separate per location and
  conversation. An accepted submission clears only the exact submitted draft
  object, including when its view has since unmounted.

Wanex does not currently have a first-class Project entity. Existing recency and
group organization remains; permission roots are not treated as projects. A
future project navigator must introduce explicit project identity and location
binding rather than infer either from a mutable directory grant.

## Offline and persistence

A disconnected location retains its index and up to 16 visited conversation
snapshots in memory. Cached conversations can be read, but sending, mutations and
attachment uploads cannot use cached authority. An unvisited offline conversation
cannot be fabricated. Reconnection refreshes canonical Host state; it does not
retry previous tool operations. Other locations remain usable.
Failed snapshot envelopes are treated as failed reads, not empty successful
histories. Failed reconnect attempts preserve the cached view and drafts; a
replacement connection reselects the current conversation using a read-only
selection action before becoming visible.

Desktop's loopback origin can change port at each launch. The display index and
creation-location preference therefore live in the current profile's
`desktop.navigation` configuration entry, owned by Main and written using the
existing configuration CAS. No browser-origin persistence is used. IPC admits
only bounded validated navigation metadata. The index stores titles, raw session
IDs, timestamps, revisions and endpoint fingerprints, never credentials, message
bodies, resource capabilities or execution permissions. It survives an offline
restart. Cached message bodies and draft text are not persisted by this index.
Profile identity/configuration changes invalidate cached data; a replacement
server never receives another server's drafts or authority. Cache failures do
not prevent normal chatting.

## Verification

Focused tests cover per-server generation isolation, concurrent connection
initialization, event buffering, stale-handle rejection, duplicate session IDs,
offline read-only behavior, profile replacement and draft ownership. The shared
UI suite verifies creation-only selection, header identity, navigation callbacks,
offline send blocking and the first-snapshot publication race.
Selecting the already visible conversation is a no-op, avoiding a redundant
navigation lock before an immediate Settings action.

`apps/desktop/acceptance/locations/inspect.mjs` runs a freshly packaged Desktop
against two packaged local TLS Assistant servers and a controlled model fixture.
It exercises actual connection forms, location selection, background streaming,
keyboard navigation, drafts, disconnection, cached reading and offline restart.
No paid model endpoint or production profile is involved.
