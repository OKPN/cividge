# システム不変条件 (System Invariants) - Cividge Frontend

> **読み方**: 設計の5原則（最小プリミティブ / 既存で駄目なら新プリミティブ / 例外を作らない / 等価は等価に扱う / 正本と射影を分ける）から導かれる不変条件を原則順に並べる。語彙の正本は [PRIMITIVES.md](PRIMITIVES.md)、ライフサイクル契約は [SPEC.md](SPEC.md)。
>
> **ミラー規約**: 第A部の17節は `cividge-kv-worker/INVARIANTS.md` と同文で意図的に相互ミラーしている（BYOC のため各リポジトリは単独で完結する）。共有節を編集したら両方へ反映せよ。共有ID集合と `INV-MANUAL-LAST-PLACEMENT-RELEASE` の `kuboSkipMediaPin` 言及のドリフトは `test/cross-repo-parity.test.js` が検出する。
>
> **注意**: 節ID以外の箇所で、他の節を角括弧つきIDで参照しない（パリティテストが角括弧つきIDを節として数えるため）。

---

# 第A部 共有不変条件（両リポジトリ共通）

## 原則1: 最小プリミティブ

### [INV-CLOSED-PRIMITIVES] Object / Link / Placement は閉じた3つ
* **Object** は最終バイト列の `sha256:<小文字digest>`。R2 key・Filebase/Kubo CID・provider・bucket・配信経路は ObjectId に関与しない。同一バイト列は R2/Filebase/Kubo を跨いで1つの ObjectId、異なるバイト列は別 ObjectId。
* **Link** は canonical `host:filename`、**Placement** は物理配置 `(kind, locator)`。
* Object 作成後にバイト列を変えない。変換・メタデータ処理・EXIF・MP4 FastStart は作成前に完了させ、異なるバイトは新 Object とする。conflict 判定前に既存 locator へ異なるバイトを PUT しない。
* CID フィールドは実 CID か不在のみ。backend 名（`"r2"` 等）を入れない。CIDv0 の大小文字を保つ。
* 動画サムネイル等の派生物は親 Object に従属する派生表現（`?preview=1`）で、独立した Link / Placement / 公開 KV を持たない。親の最後の Link 解放でのみ cleanup する。`foo.thumb.webp` という実アップロードは通常の Link。
* FIFO・Gateway・漂流観測・各種 cache は新プリミティブではなく、ポリシー／取得経路／観測／最適化である。4つ目のプリミティブは既存3つで表現不能と証明し、PRIMITIVES.md の審査ログに記録してから追加する。

### [INV-READ-IS-SIDE-EFFECT-FREE] 読み取り・描画は副作用を持たない
* GET / HEAD / 一覧取得 / 描画は、KV put・delete、台帳再登録、外部通信の連打、storage 探索を起こしてはならない（書き込み枠を1回も消費しない）。
* 禁止: 副作用の密輸、起動時バルク実行、存在しないことが自明なキーへの憶測照会、ゾンビ自己修復、キャッシュ迂回（`no-store` の濫用）、通信後に置くガード。
* 不整合は自動フォールバックで隠さず、作成・削除フローの根本原因を直す。未知キーはエッジで即 404。
* 描画は採用済み snapshot から DOM を作るだけ。観測は明示 refresh の generation に属し、古い結果を snapshot へ採用しない。

## 原則2: 既存で駄目なら新プリミティブ（意味を二重に持たない）

### [INV-SINGLE-CANONICAL-STATE] 同じ意味は1つの canonical 表現
* UI は人間向けにラベル・グループ・段階操作へ展開してよいが、保存・実行時は1つの canonical state へ正規化する。表示上の区別を永続 state・authority・プリミティブへ昇格させない。
* 例: `conversionMode` は `passthrough | webp | jxl | jpeg` の1つだけ。`filenamePolicy` は `{original}` か具体 pattern（空入力は `{original}`）で、rename boolean を持たない。Kubo 状態は `kuboPlacementState` 1つ（`PIN_REQUESTED`≠`PINNING`≠`PRESENT`）。旧 `kuboStatus` / フラグ `f & 2` は境界関数 `resolveKuboPlacementState` でだけ読み取り互換とし、書き込まない。
* 可変 state には意味上の owner を1つ定める。managed 一覧の snapshot と観測 generation は managed owner 経由でのみ更新し、R2用・Filebase用・View用の別正本を増やさない。View は intent を集めて状態を表示するだけで、domain state の authority にならない。

## 原則3: 例外を作らない

### [INV-NO-IMPLICIT-HOST-EXCEPTIONS] ホスト・リレーに例外・暗黙既定を作らない
* 公開 ingress は `/r/<full-public-host>/<filename>` の1種類。`<full-public-host>` は `STATIC_RELAY_PUBLIC_HOSTS` との完全一致のみ。短縮名・first-label・暗黙のデフォルトホスト・単体キー・ドメイン末尾（`.pages.dev` 等）の列挙を持たない。host が特定できない／現行仕様に反するアドレスは物理探索前に 404。
* `/r/` は routing / security 分類であり Link identity ではない。flatten せず、relay host の集合を Cloudflare Security Rule へ漏らさない。Zone-level Rate Limit は別の abuse-control policy。
* 互換性プローブは HTTP 応答の事実で分類する: 静的リレーは `/r/<full-public-host>/404-character.webp`、Worker 直結は `/404-character.webp`。いずれも `X-Cividge-Relay-Host` が選択 host と完全一致した場合のみ合格。他の登録 relay 経由で得た 200/webp は選択 host の合格ではない。
* relay host は `STATIC_RELAY_PUBLIC_HOSTS` で一元管理し、正規リレー経由のアクセスを `allowedHost` 制限で不当に遮断しない。

### [INV-NOT-FOUND-IS-AUTHORITATIVE] 不存在と一時障害を混ぜない
* 404 は、成功した canonical KV 照会が不存在／失効を確認した場合のみ。KV・origin の障害は 503 + `no-store` とし、404 の負キャッシュにしない。
* Link projection が存在する場合、上流（R2 / IPFS / Filebase / Kubo）の不達は 503 + `no-store`。404 を `s-maxage` で固定しない。明示的な期限切れは 404。正常な KV miss の 404 は browser `max-age=0`、shared TTL 最大60秒。
* 人が開く 404 HTML は画像を data URI で内包し、単一 HTTP response だけで描画できる。古い edge cache で置換されない。
* 管理一覧の観測失敗は「0件」ではない。前回 snapshot を保持して失敗を表示し、明示 Refresh が成功して 0 件を返した場合だけ空を採用する。

### [INV-DELIVERY-SINGLE-LOOKUP] 配信は単一 host・単一キーを1回だけ照会する
* 特定された単一 host の `host:filename` を KV で1回だけ照会する。総当り、DO 呼び出し、list、miss 時の storage 探索・修復をしない。台帳の明示 `backend` で R2 と IPFS を相互排他にし、R2 に実体が無く `contentCid` がある場合は Filebase gateway を除外する。
* Cloudflare 無料枠（KV read 10万/日、write/list 1,000/日）の内側で自活し、消費の大半を攻撃バッファとして残す。通常操作で `kv.list()` 全件走査をしない。

## 原則4: 等価な要素は等価に扱う

### [INV-PEER-LINKS-EQUIVALENT] 全 Link は対等な peer
* すべての Link は `host:filename` の順序のない peer（ハードリンクモデル）。元／別名の主従、ホスト名のない特権キーを設けない。peer の作成は既存 Link を変更しない。
* Link 削除は authority begin → KV projection delete → complete の二段階で、途中失敗は同一 identity で再試行できる。active Link と pending removal が共に0のときだけ Object は release candidate になる。
* 配信ドメインは Link の属性。Worker 検証済みドメインは R2 / Filebase で等価に共有される。カードの配信ドメインは rawKey と metadata で固定され、ドメインセレクタ・他カード操作・エイリアス作成で動かない。ファイル名単体をキーにドメインを記憶しない。

### [INV-BYOC-NO-DEVELOPER-PRIVILEGE] 開発者も1ユーザーで、環境は等価なインスタンス
* フロントは全ユーザー共通の静的エントリ。Worker / KV / storage は各ユーザーが自己調達・自己管理する。開発者個人の token・account id・個人ドメイン・実ファイル名・ローカルパスをコード・設定・テストへ hardcode / commit しない。接続設定は localStorage か Worker secrets から供給する。
* Worker・リレー未設定でも、素の R2 / Filebase 単体で 100% 独立動作する（`hasAdminAccess() === false` では台帳登録を静かにスキップし、ブラウザから直接 PUT、選択 origin の URL を使用）。Worker の存在を前提としたコードを混入させない。

## 原則5: 正本と射影を分ける

### [INV-KV-DISPOSABLE-PROJECTION] 正本は DO、KV と localStorage は射影
* 正本: `LinkBinding` DO = Link key の一意性・generation・BOUND/RETIRED・Link policy（期限・cachePolicy・パスワード）。`ObjectLifecycle` DO（ObjectId 名）= Object↔Link 関係・Placement lifecycle・release。KV = 配信 projection と runtime 設定（`config:ipfs_gateways`）。localStorage = 設定と UI / recoverable cache。
* KV を破棄しても DO の状態や物理実体は消えない。KV miss を release 許可や storage 探索の根拠にしない。旧 schema の KV record に互換の権利はない。
* 空の KV namespace への切替は semantic cutover の境界にできるが、ObjectLifecycle と LinkBinding も新 namespace へ向ける。同じ CID は新 authority で再利用可能で、旧物理実体は自動削除しない。物理観測を Link へ昇格させない。
* 新 Link は authority の commit 後に KV へ publish する。acknowledged な TTL 変更は LinkBinding の monotonic revision で read-your-writes とし、古い KV 観測で巻き戻さない。
* KV list 結果・localStorage 件数・クライアントの `isCidShared` 等から release を許可しない。

### [INV-CACHE-DOES-NOT-BECOME-AUTHORITY] キャッシュは権限にならない
* キャッシュ応答で Link の存在・公開権限を確定しない。Worker 内の本文 cache hit でも現在の KV projection を確認する（projection fingerprint）。purge は best-effort で即時失効保証ではない。
* 新たに返す freshness（browser / edge / upstream）は Link の残存期限でキャップする（過去に配った freshness は遡及取消できない）。Filebase / Kubo のいずれも `PRESENT` 未確認なら public edge は最大1日。
* 公開応答 cache と Worker→gateway の upstream fetch cache は別ポリシー。upstream cache hit は Placement の証拠ではない。

### [INV-IPFS-DRIFT-IS-OBSERVATION] Gateway と漂流状態は観測
* Public IPFS Gateway は CID の取得経路（Retrieval Capability）であり Placement ではない。成功・失敗は観測で、Object / Link / Placement の lifecycle を変えない。Filebase provider 経由の経路と public gateway を混同しない。
* 観測は明示 Refresh のみ。`AVAILABLE` / `NOT_FOUND_FROM_CHECKED_GATEWAYS` / `UNAVAILABLE` を区別する。gateway の 404 は IPFS 全体からの消失証明ではなく、timeout・rate limit・混在応答は未発見ではなく `UNAVAILABLE`。
* 観測から Link 削除・KV mutation・release・自動退役（連続失敗回数によるものを含む）を発火しない。管理 Placement が無くても Link は有効であってよい（配信の永続性は保証されない）。一覧から隠す操作は同一ブラウザの presentation だけを変え、明示操作で再表示できる。

### [INV-LOCAL-FIRST-UI] 表示は手元、状態遷移の許可はサーバー
* 通常操作（追加・削除・リネーム・メタデータ変更）の後に全件再フェッチせず、localStorage / メモリを差分更新して再描画する。ローカル台帳があれば起動・タブ遷移時のサーバー通信はゼロ。サーバー同期は明示的な「更新」のみ。
* 並び替え・フィルタ・同名警告は手元で解決してよい。Link 作成・削除、最後の参照判定、Placement release は canonical ObjectRef の DO を必ず通す。
* このブラウザで acknowledged された削除・TTL 変更は snapshot と保存済み projection の両方へ反映し、古い取得結果・cache で巻き戻さない。削除表示は VISIBLE→ABSENT の一方向（明示 re-upload / rebind の新 generation だけが再表示できる）。復元した行は現在の存在証明ではないが、非表示にする理由でもない。

## ライフサイクル・配信の固有契約

### [INV-SINGLE-PLACEMENT-AUTHORITY] release は ObjectLifecycle が発行する claim のみ
* 1つの ObjectId の全 Link・Placement は1つの ObjectLifecycle DO が決定する。`createLink` / `removeLink` は authority を通る。Link 集合または pending removal が空でない限り Object 全体を release しない。
* 物理 release は当該 ObjectId の current claim（`claimId` + `generation`、永続 lease 付き）が必要。stale generation の report は拒否し、同一完了 report は idempotent に受理する。abandoned claim は有限時間で再 claim 可能に戻る。`PIN_REQUESTED`≠`PINNING`≠`PRESENT`。
* FIFO・期限切れ・手動削除・Civitai cleanup は release を「要求」するだけで許可しない。実行者は、R2 = Worker、Filebase S3 / Kubo = capability を持つブラウザ（発行済みタスクのみ実行し成功または retryable を report）。ブラウザ保持 credential は信頼境界であり lifecycle authority ではない。S3 Placement は exact `(bucket, key)` を持つ。
* release 失敗は retryable のままで成功に変換しない。明示 re-upload は PUT 前に同一 locator を読み取り確認して `PRESENT` か `RELEASED` へ収束させる。進行中 claim・異なる locator・未検証 identity は上書きしない。`RELEASING` は claim の完了・失効まで linkable でなく、plain `createLink` で `RELEASED` を復活させない。同一バイトの同一 Link への再 upload は idempotent。

### [INV-MANUAL-LAST-PLACEMENT-RELEASE] 最後の管理 Placement の明示解放
* FIFO / 自動容量解放は、active Link が残る Object の最後の `PRESENT` managed Placement を解放してはならない。一般ファイル、および動画・音声で `kuboSkipMediaPin` が無効な場合、FIFO は先に Kubo へ保存するか、警告してスキップする。
* ユーザーがその保存先を明示的に外す操作では、他に `PRESENT` managed Placement が無い場合に限り、配信保証が失われる旨を確認した後、ObjectLifecycle が解放を許可してよい。Link は削除せず、通常の release claim / actuator / report を経由する。
* 例外的に、付随する全 Link を通常の Link 削除経路で先に退役させ（参照数を0にし）てから release を要求する FIFO Link 退役経路が2つある:
  1. **期限切れ Object**: 全 Link が `expiresAt` を過ぎた Object（公開配信では既に 404）は FIFO が優先的に退役させ、Kubo 保存は行わない。
  2. **ストリームメディアの Worker 防御（`kuboSkipMediaPin`、デフォルト ON）**: R2 カスタムドメイン外の動画・音声 Range は Worker のクォータを消費するため、このポリシーが有効な間、FIFO は全 Link を退役させ、Kubo へ pin せず Placement を解放する。無効化すると上記の Kubo 保存要件に戻る。

### [INV-PASSWORD-GATE-CANNOT-BE-BYPASSED-BY-PRESENTATION] パスワード・期限の境界
* 公開本文・Range・preview・OGP は同じ Link のパスワード／期限の境界に従い、認証前に storage URL・object key・CID gateway URL・本文を返さない。認証成功応答と保護本文は `no-store`。session は canonical Link identity・generation・ObjectId・パスワード署名素材に束縛し、独立した session 台帳を持たない。

### [INV-KUBO-001] 自宅 Kubo は対等な IPFS ピアとして到達可能であること
* 自律分散配信には、外部ピアがブロックを発見・取得できる通信要件が必要: (1) UPnP / AutoNAT / AutoRelay / hole punching による対外到達性、(2) `Routing.Type` は `auto` 以上（`dhtclient` は Provider Record を告知しないため自律配信では使用禁止）、(3) `Experimental.OptimisticProvide: true`。
* 特定の私設トンネルによる特権配信に依存せず、Content Addressing に従う。

### [INV-DELIVERY-003] ピン状態に応じた gateway 優先順序
* 問い合わせ順序は `kuboPlacementState`（互換: フラグ `f & 2`）と `unpinned` に応じて動的に決め、Filebase の Egress を保護する。
  1. `KUBO_GATEWAY_URL`（自宅 Kubo の専用 gateway）が設定されていれば最優先。
  2. `kuboPlacementState: "PRESENT"`: 現役の公開 gateway 群を優先し、Filebase gateway は最終フォールバック。
  3. Filebase pin 中・`unpinned: true`（漂流）: `ipfs.filebase.io` を先に、次に設定済み公開 gateway。漂流中の Link は有効だが pin や edge cache の継続は保証されない。
* gateway の具体的な一覧と地域順は `GatewayConfig`（runtime 設定）であり不変条件ではない。429 で遮断する無料非認証 gateway は候補から除外する。

---

# 第B部 フロントエンド固有の不変条件

## B-1. ドメイン・ストレージ境界

### [INV-FRONT-DOMAIN-STORAGE-SCOPE] カード帰属と直結ドメインの排他
* カードの帰属ストレージは KV metadata の `backend` で固定し、一覧振り分けは同名オブジェクトの有無に依存しない。`backend: "filebase"` は R2 一覧へ、`backend: "r2"` は Filebase 一覧へ混入させない。peer Link 作成時も `backend` を明示して継承し、Filebase 由来は CID を引き継ぐ。
* 互換レイヤ（Worker）のプローブに合格した配信ドメインは Link 層の共通ドメインとして R2 / Filebase で自動共有する（手動ミラー登録の UI を持たない）。
* 直結・未検証ドメイン（`hasCompatLayer: false`）だけがストレージ間で排他: 他方ストレージへの同一ドメイン登録と、他方のファイルが台帳に残るドメインの再利用（宗派替え）を拒否し、配信中ファイルが残るドメインの削除もブロックする（共通ドメインは両ストレージの台帳を確認する）。

### [INV-FRONT-003] 単一ファイルは十進 80 MB 以下
* 入力と実際に保存する最終バイト列の双方を 80,000,000 バイト以下に制限する（表示の「80 MB」は十進）。ブラウザ内の CID 計算・EXIF 処理でのモバイル OOM を避け、edge cache の単一ファイル上限に余裕を残すため。

### [INV-STORAGE-006] 実体を持たない台帳行を重複排除の根拠にしない
* 重複排除検査（`findR2ObjectByHash` / `findFilebaseObjectByCid`）は、`isFromS3 === false` の行（容量解放済み・Kubo 単独保全・漂流中）を無条件にスキップし、実体を確実に PUT する。

## B-2. 管理一覧（Managed View）

### [INV-MANAGED-VIEW-IS-PROJECTION] 管理一覧は Link・Placement の射影
* 項目は `link` か `local` を明示する。`link` は canonical `removeLink`、`local` はそのブラウザの `retireManagedEntry` で退場し、local 退場は物理 Object・Placement・他の Link を削除しない。R2 / Filebase / Kubo の実体の出現・消失は Observation であり、行の作成・退場そのものではない。Filebase / R2 の実体の直接削除を一覧削除の fallback にしない。
* 前回観測の一覧は同一 origin の localStorage から復元して表示を継続する。cached / fresh は UI projection の鮮度であり、`HistoryLink` / `CachedLink` という別の Link domain state ではない。authoritative な削除後は RETIRED generation を保持し、明示 Refresh は BOUND かつ KV projection の generation が一致する Link だけを採用する（古い KV・観測・削除前に開始した非同期取得で復活させない）。
* 画像・動画 preview の失敗は preview だけを placeholder に戻し、行・Link・Placement を削除・無効化しない。画像の読込失敗時の S3 署名付き取得は描画ではなく独立した presentation event から実行する。

### [INV-PREVIEW-IS-DERIVED-PRESENTATION] プレビューは親 Object 由来の再生成可能な表示
* 動画 preview は親 Link の `?preview=1`（canonical KV 照会・期限・パスワードの境界を通る）から取得する。ブラウザ cache は親 ObjectId をキーとし、同名でも ObjectId が異なれば再利用しない。preview を Link / Placement の存在証明や削除許可に使わない。
* 一度取得した preview は reload 後・起動時の初期描画で利用してよく（Service Worker の静的 asset cache 更新でも保持）、managed 一覧の Refresh を要しない。cache miss 時は既知の公開 Link の `?preview=1` だけを個別取得できる。ファイル名の `.thumb.webp` だけを根拠に行を隠さない。

## B-3. ブラウザ内の秘密情報・権限

### [THREAT-MODEL-BROWSER-CREDENTIALS] 脅威モデル
* provider credential は、同一 origin / profile での長期保存と明示的な portable 復元のため browser-local storage へ保存してよい。完全に侵害された browser profile、強い権限を持つ悪意ある拡張、OS 侵害への耐性は仮定しない。

### [INV-CIVIDGE-MUST-NOT-EXPOSE-LOCAL-SECRETS] ローカル秘密を流出させない
* local secret を XSS、unsafe rendering、通常 URL、ログ、diagnostics、build artifacts、意図しない export へ流さない。明示的な portable export は認証付き暗号化とし、復元キーは URL と別に渡す。upload-only token を含む curl / BAT / sxcu は明示した client export として扱う。
* filename・metadata・provider 応答・URL・設定文字列を実行可能な HTML / JavaScript へ変換しない（`textContent` / safe DOM を優先、テンプレートの可変値は escape、URL は scheme と userinfo を検証）。

### [INV-BROWSER-CREDENTIAL-BLAST-RADIUS] credential の届く範囲を最小にする
* browser credential は無関係な bucket・service・account administration へ届かない scope にする。R2 は Cividge bucket 限定の Object 権限、Filebase S3 key が account-wide なら Cividge 専用 account を境界とする。実 scope は provider 側で設定・確認し、UI の bucket 名を権限制限とみなさない。

### [INV-CONFIGURATION-IS-PORTABLE] 設定は portable に復元できる
* 永続設定は必要な provider credential を含め、明示的な portable backup から別ブラウザへ復元できる構造を維持する。storage 方式の変更自体を安全性の目標にしない。

### [INV-NO-UNNECESSARY-PERMISSION-PROMPTS] 不要な権限要求・ポップアップを出さない
* 不変条件やセキュリティ境界がそれなしでは守れない場合を除き、永続ストレージ（`navigator.storage.persist()`）・通知・位置情報などの権限要求や無用な確認ダイアログを起動時・暗黙に出さない。ユーザーの明示的な意図、またはそれなしでは不可逆な破壊・境界侵害を防げない場面に限る。

### [INV-QR-IS-READABLE-AND-SEMANTIC] QR は読取可能で意図した情報を運ぶ
* 想定する表示環境でスマートフォンのカメラから読める大きさ・鮮明さ・quiet zone で描画し、デコード結果が説明どおりの値であること。URL QR は Cividge の復元画面を開き、復元キー QR はキー文字列だけを渡す。容量超過は明示し、現実的な payload で自動デコード / round-trip を検証、リリース前に実端末で確認する。

## B-4. 外部連携・検証プロセス

### [INV-CIVITAI-CANONICAL-DIRECT-URL] Civitai 直リンは実体ストレージ＋正本拡張子
* 共有 URL は CDN の 301 を経由せず追跡後の実体ストレージ（例: `blobs-b2.civitai.com`）の正規識別子へ直結し、末尾にバイナリ先頭のマジックナンバーで確定した真の拡張子を `?.<ext>` で付与する。推測や API の仮値（一律 `.jpeg`）を使わない。

### [INV-VERIFY-HUMAN-FIRST] 人間の通常操作を先に検証する
* syntax / build / 起動確認の後、通常操作の Human Exploratory Checkpoint を必ず通す。通常ユーザーが容易に発見できる不具合が残る間は、deep E2E / failure injection に進まない。Human test は操作の連続性と期待を、machine test は race・stale generation・retry・idempotency を検査する。
