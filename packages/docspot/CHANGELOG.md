# Changelog

## [0.6.0](https://github.com/francoischalifour/docspot/compare/0.5.0...0.6.0) (2027-01-01)


### ⚠ BREAKING CHANGES

* read `pageUrl` instead of `page` from the `chat.submit` event.
* rename the `query` prop to `searchQuery` and `onQueryChange` to `onSearchQueryChange`.

### Features

* let `loadPage` and the `transport` function return without a promise ([349c7e6](https://github.com/francoischalifour/docspot/commit/349c7e614d0fcb85572f8da6846da382cb0e1241))
* name the conversation in the `conversation.new` event ([349c7e6](https://github.com/francoischalifour/docspot/commit/349c7e614d0fcb85572f8da6846da382cb0e1241))
* rename `page` to `pageUrl` in the `chat.submit` event ([6e088ac](https://github.com/francoischalifour/docspot/commit/6e088ac6d72516106b9962deab4b3460950dd947))
* rename `query` and `onQueryChange` to `searchQuery` and `onSearchQueryChange` ([349c7e6](https://github.com/francoischalifour/docspot/commit/349c7e614d0fcb85572f8da6846da382cb0e1241))


### Bug Fixes

* cancel stale search and chat requests and bound saved history ([#41](https://github.com/francoischalifour/docspot/issues/41)) ([ef35a6a](https://github.com/francoischalifour/docspot/commit/ef35a6aac37cba8b7520727cd4525d34e72bb387))
* find Chinese words in Firefox ([6e088ac](https://github.com/francoischalifour/docspot/commit/6e088ac6d72516106b9962deab4b3460950dd947))
* keep chats through reloads and across tabs, and recover from failed search and loading ([#45](https://github.com/francoischalifour/docspot/issues/45)) ([1404d08](https://github.com/francoischalifour/docspot/commit/1404d0876d56f28d5a7ff68b1111def636ef9d9f))
* keep text typed while search loads in order in Safari ([6e088ac](https://github.com/francoischalifour/docspot/commit/6e088ac6d72516106b9962deab4b3460950dd947))
* keep the send button at the end of the composer with a site's tooltips ([#39](https://github.com/francoischalifour/docspot/issues/39)) ([f8c2450](https://github.com/francoischalifour/docspot/commit/f8c2450f01c198bda04d085c33f2874d5733d25e))
* let an item's action focus the page ([6e088ac](https://github.com/francoischalifour/docspot/commit/6e088ac6d72516106b9962deab4b3460950dd947))
* search once for composed text in Firefox ([6e088ac](https://github.com/francoischalifour/docspot/commit/6e088ac6d72516106b9962deab4b3460950dd947))
* show the preview skeleton before the first preview loads ([#37](https://github.com/francoischalifour/docspot/issues/37)) ([faeb948](https://github.com/francoischalifour/docspot/commit/faeb948a9a1b8a6b0cde92f7a329ecfdbec5a280))

## [0.5.0](https://github.com/francoischalifour/docspot/compare/0.4.0...0.5.0) (2026-11-24)


### ⚠ BREAKING CHANGES

* `useDocspot().setDraft` becomes `draftQuestion`, and `useDocspot().close()` is removed; call `closeSearch()` and `closeChat()`. `context.prompts` and a page's `prompts` become `suggestions`, and the `chat.submit` source `prompt` becomes `suggestion`. The `history.clear` event becomes `search.clearRecent`. `DocspotRootProps` and `DocspotPageActionsProps` are removed; use `DocspotProps` and `DocspotPreviewProps`. `defineItem`, `shouldPrioritizeChat`, `slots.shortcut`, and `DocspotShortcutProps` are removed. `DocspotSearchParams.locale` is required, so code calling a search function itself passes one, such as `{ code: 'en' }`.

### Features

* make the search and chat shortcuts configurable ([#34](https://github.com/francoischalifour/docspot/issues/34)) ([f05cd5c](https://github.com/francoischalifour/docspot/commit/f05cd5c9ff18c7ab753c793de37ab971da5a5eee))


### Code Refactoring

* name the API by what it does, and drop what it does not need ([#36](https://github.com/francoischalifour/docspot/issues/36)) ([ce83d2e](https://github.com/francoischalifour/docspot/commit/ce83d2e7d1568820404cc2f88804cbc41f4e6a53))

## [0.4.0](https://github.com/francoischalifour/docspot/compare/0.3.0...0.4.0) (2026-11-23)


### ⚠ BREAKING CHANGES

* `defaultMessages` is removed; import `en` from `docspot/locale` instead, and read its `messages`. Messages naming the assistant default to `{assistant}` templates. `CONTEXT_FIELD` is no longer exported. Calling `preventDefault()` in a handler passed to a part, or to a `render` element, now skips Docspot's handler for that event.
* `<Docspot.ChatPanel launcher />` becomes `<Docspot.ChatLauncher />` beside `<Docspot.ChatPanel />`. The `loadPage` prop becomes `context.loadPage`. `createDocspotUrl(url, { search })` becomes `createDocspotUrl(url, { query })`. `messages.trigger.searchAndAsk` becomes `messages.trigger.searchWithAsk`.

### Features

* add locales, a name for the assistant, and props on every part ([0366499](https://github.com/francoischalifour/docspot/commit/0366499ec4522dc8726189aeeb7a5a4b95f960b7))
* let sites replace icons with slots.icons, and set their stroke ([#30](https://github.com/francoischalifour/docspot/issues/30)) ([d312f94](https://github.com/francoischalifour/docspot/commit/d312f941a31ca41a9669958a1e3c3eccf4b93669))
* **locale:** follow the locale's language beyond its text, and add Arabic ([7a8688a](https://github.com/francoischalifour/docspot/commit/7a8688a0eda55f0770c99b5e1708042478f74beb))
* **locale:** pluralize counted words with Intl.PluralRules ([7b86a0c](https://github.com/francoischalifour/docspot/commit/7b86a0c9f0becbc0dbbda20603e9175cb99116fa))


### Bug Fixes

* preserve search context in excerpts and docs navigation ([#32](https://github.com/francoischalifour/docspot/issues/32)) ([d9e694f](https://github.com/francoischalifour/docspot/commit/d9e694f1775848fba46e5e918793255d2b7179d5))
* preserve state across failed and interrupted interactions ([#26](https://github.com/francoischalifour/docspot/issues/26)) ([9283140](https://github.com/francoischalifour/docspot/commit/928314012a69d4f87d9ca36fda1683250c8a180d))
* **search:** keep search open with its query when an action runs with ⌘ or Ctrl ([#28](https://github.com/francoischalifour/docspot/issues/28)) ([b93b7dd](https://github.com/francoischalifour/docspot/commit/b93b7dd5cbcb6cfde16c1ce5c117aee4de9c726a))
* **ui:** draw every icon at the same stroke weight, and refine the switcher ([#29](https://github.com/francoischalifour/docspot/issues/29)) ([cf359c2](https://github.com/francoischalifour/docspot/commit/cf359c2c254c1043d593b5cea6be992934043de4))
* **ui:** keep tooltips and menus beside their trigger, and let sites draw tooltips ([#31](https://github.com/francoischalifour/docspot/issues/31)) ([d496deb](https://github.com/francoischalifour/docspot/commit/d496deb9b8393bc14849cb5259916f949b33e950))


### Code Refactoring

* tighten the API so each part and option does one thing ([513f8b6](https://github.com/francoischalifour/docspot/commit/513f8b6fbac78efc5745a7af48303d48f43d69aa))

## [0.3.0](https://github.com/francoischalifour/docspot/compare/0.2.0...0.3.0) (2026-11-23)


### Features

* open search faster and let integrators control preloading ([#22](https://github.com/francoischalifour/docspot/issues/22)) ([cb30d5d](https://github.com/francoischalifour/docspot/commit/cb30d5dfb7e8913e9ef38663c8e3f111ede01bc9))
* **search:** keep search open until navigation settles ([#20](https://github.com/francoischalifour/docspot/issues/20)) ([08da5dc](https://github.com/francoischalifour/docspot/commit/08da5dc3210e1b29db8e9ab41f50a8f94c37d003))


### Bug Fixes

* follow client router links, keep inline URL adapters stable, and explain misuse ([#24](https://github.com/francoischalifour/docspot/issues/24)) ([1d2f37f](https://github.com/francoischalifour/docspot/commit/1d2f37f71343ef3fef0c80c76aa5dc9d2b0aa4d3))
* keep input, focus, and place through chat startup and common interactions ([#23](https://github.com/francoischalifour/docspot/issues/23)) ([f733ba7](https://github.com/francoischalifour/docspot/commit/f733ba7417ac52ed1a946b8af2ada5eb85b10696))
* open site results in place, mark stopped answers, keep switcher focus, and tighten types ([#25](https://github.com/francoischalifour/docspot/issues/25)) ([9e42408](https://github.com/francoischalifour/docspot/commit/9e42408c84727913d3b044eed351f161d802c198))

## [0.2.0](https://github.com/francoischalifour/docspot/compare/0.1.0...0.2.0) (2026-11-22)


### ⚠ BREAKING CHANGES

* keep search results apart from site items ([#16](https://github.com/francoischalifour/docspot/issues/16))
* `search.continueConversation` and `chat.newConversation` messages are removed; override `search.continueChat` and `chat.newChat`.
* `DocspotSearchResult` and `DocspotCommand` are replaced by `DocspotItem`: `url` and `run` become `action`. `defaultResults` becomes `defaultItems`, `commands` becomes `items`, and a search response object returns `items` instead of `results`. Slot props and the handoff context pass `item`/`items` instead of `result`/`results`, and the `resultIcon` slot now draws every item without its own `icon`, actions included. The `search.command` event folds into `search.select`, which carries `item`. The `messages.search.commands` key is now `actions`. MiniSearch documents set `action` instead of `url`.

### Features

* add commands, things to do found by typing in search ([#8](https://github.com/francoischalifour/docspot/issues/8)) ([89e8d62](https://github.com/francoischalifour/docspot/commit/89e8d62263748b84f5a738bf60e0245d0f4c5e9f))
* add createSearch ([d539a57](https://github.com/francoischalifour/docspot/commit/d539a57ec62957865a091698a3d6b04a4ffe32a9))
* **chat:** render tool calls in answers ([a0dad81](https://github.com/francoischalifour/docspot/commit/a0dad81ed1583fb62582be5bc419f30a1d840f3a))
* control search and chat open state and the query ([3111627](https://github.com/francoischalifour/docspot/commit/31116276590c9d651ec887be7c48be568123665a))
* keep search results apart from site items ([#16](https://github.com/francoischalifour/docspot/issues/16)) ([3b043dd](https://github.com/francoischalifour/docspot/commit/3b043dd7f806ff6f288d49d42df6c20d0f717e16))
* keep useDocspot methods stable across renders ([24e4171](https://github.com/francoischalifour/docspot/commit/24e4171fdc630ffc7a139f599e7a5209f0979ad9))
* mark React chunks 'use client' for React Server Components ([a8bbf0b](https://github.com/francoischalifour/docspot/commit/a8bbf0ba7f6e2306b78aefcd662c5b35bc6382cc))
* render triggers as your own element with a render prop ([583ec12](https://github.com/francoischalifour/docspot/commit/583ec12ef7b1f66696f9d48c87a2119419e796e0))
* scope shortcuts and docked layout to an owner element ([a806525](https://github.com/francoischalifour/docspot/commit/a806525903dd6efbbea96203d6d3edd540d57be8))
* simplify defaults to one Ask AI path and no empty preview pane ([#4](https://github.com/francoischalifour/docspot/issues/4)) ([079366d](https://github.com/francoischalifour/docspot/commit/079366d78ac2fb52d6fb0eaffb84fc87dea7be2a))
* **styles:** document every token and fix dark and contrast defaults ([94e7ed9](https://github.com/francoischalifour/docspot/commit/94e7ed9f3504407070d8b00cf552b206921d57b1))
* **styles:** match native parts to the palette, and theme any section ([40e6f46](https://github.com/francoischalifour/docspot/commit/40e6f46263a407e3ba678e62b502fd95971302e9))
* support right-to-left pages ([65acb40](https://github.com/francoischalifour/docspot/commit/65acb4095e720407d564af4bdbbc8f6648f7bc53))
* unify search results and commands into one item shape ([#9](https://github.com/francoischalifour/docspot/issues/9)) ([519ca72](https://github.com/francoischalifour/docspot/commit/519ca72e54d3db430e50717bb7db976f71445cc9))


### Bug Fixes

* accept AI SDK 6 and 7 and MiniSearch 6 as peers ([#15](https://github.com/francoischalifour/docspot/issues/15)) ([c6c795f](https://github.com/francoischalifour/docspot/commit/c6c795fe5ba6e17360a30e2e0e254a1eae775f22))
* **chat:** draw the source arrow in proportion to its label ([260684b](https://github.com/francoischalifour/docspot/commit/260684bf44a3a071fd8c686fc03f29c335c49931))
* **chat:** hide generic progress while a tool's renderer shows its own ([6918dc1](https://github.com/francoischalifour/docspot/commit/6918dc1f915ff6751fd9bedf092eba1991f59508))
* **chat:** open sources in place and jump only to unread content ([77b8909](https://github.com/francoischalifour/docspot/commit/77b890984f689746be8bbfa72e745f2b617a8127))
* **chat:** recover from startup failures without resending questions ([484c403](https://github.com/francoischalifour/docspot/commit/484c4038f2a9091ac29fa67e5ff897ba38875065))
* **chat:** show a search for the question as asked as thinking ([f39acb7](https://github.com/francoischalifour/docspot/commit/f39acb78d67a14ab63c9640bb44185158ef3f77c))
* **chat:** synchronize history and isolate session lifecycles ([e26c18b](https://github.com/francoischalifour/docspot/commit/e26c18ba2e4a0ef3452ac4b0abd870bbe03ba2c9))
* keep consumer trigger props and message overrides working ([71767cb](https://github.com/francoischalifour/docspot/commit/71767cb57e67681c5500bc7207f16eb840574c5e))
* keep keyboard shortcuts working on non-Latin layouts ([da20bb4](https://github.com/francoischalifour/docspot/commit/da20bb4aa3e6c99346961ab9a408ec32ff5ab94d))
* keep results while a search is in flight, unify naming, raise type scale ([#3](https://github.com/francoischalifour/docspot/issues/3)) ([436daf0](https://github.com/francoischalifour/docspot/commit/436daf001e8770c32669f4f831ad02aed297caee))
* remove dead code and duplicate message keys, cancel idle preload ([#13](https://github.com/francoischalifour/docspot/issues/13)) ([c8b6a77](https://github.com/francoischalifour/docspot/commit/c8b6a7708c384f9e89f3cdece10964758f7654f8))
* **search:** align displayed results, previews, and navigation ([0671a8d](https://github.com/francoischalifour/docspot/commit/0671a8d28347b619969c1f75b28723a916f50a7b))
* **search:** highlight plain result titles and clarify ask context ([4825752](https://github.com/francoischalifour/docspot/commit/4825752cca6ee6933039ff6b5308c718ea8a1373))
* **search:** improve the Ask AI preview on wide screens ([a9b6767](https://github.com/francoischalifour/docspot/commit/a9b6767ec6fc92d9dcfb07c51489dc7ed86f7e00))
* **search:** keep configured previews visible while searching ([1e074f5](https://github.com/francoischalifour/docspot/commit/1e074f5487b99634e66904d24575f4e44add5f87))
* **styles:** support right-to-left key hints, high contrast, print, and more contrast ([b482d9e](https://github.com/francoischalifour/docspot/commit/b482d9eec4756da5bd759fea37771b452b56274c))
* **ui:** use shared shimmer for visible loading labels ([4cfa6a6](https://github.com/francoischalifour/docspot/commit/4cfa6a66314f89d13e5e4fdba735e66c3727bb1e))


### Performance Improvements

* memoize answers and load the chat panel frame with chat ([f29b476](https://github.com/francoischalifour/docspot/commit/f29b4762418602cc9e74d87659bc7b658e3857b5))
* name every regex as a constant and build none in hot paths ([c03b712](https://github.com/francoischalifour/docspot/commit/c03b712ef080e340579f5f7f68dadeda3c6617ed))
* **search:** render only the rows a selection change affects ([9c4cce5](https://github.com/francoischalifour/docspot/commit/9c4cce58f94446620db767a4e8a26897b016b379))
