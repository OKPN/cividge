# Primitive Ledger (`PRIMITIVES.md`)

Cividge の最小プリミティブ台帳です。新しいフィールド・フラグ・保存キー・状態・分岐を追加する前に、まずこの台帳で既存要素に収まるか確認してください。

---

## 1. 正本プリミティブ（閉じた 3 つ）

| プリミティブ | 正規識別子 | 正本 (Authority) | 主な状態集合 | 所有するもの・責務 |
| :--- | :--- | :--- | :--- | :--- |
| **`Object`** | `sha256:<lowercase digest>`（`ObjectId` / `ObjectRef`） | `ObjectLifecycle` DO（`ObjectLifecycleV2`） | `ACTIVE`, `RELEASE_PENDING`, `RELEASING`, `RELEASED`（`deriveObjectState()` で導出） | 最終バイト列の不変な同一性（ストレージ非依存）。`Link` 集合と `Placement` 状態を所有する |
| **`Link`** | `<host>:<filename>`（canonical Link key） | `LinkBinding` DO（`LinkBindingV2`） | `BOUND` / `RETIRED`（単調増加 `generation`） | 公開 URL の一意性・配信ドメイン・有効期限（`expiresAt`）・`cachePolicy`・閲覧パスワード。Peer Link 間に主従はない |
| **`Placement`** | `(kind, locator)`（`kind`: `r2` / `filebase` / `filebase_rpc` / `kubo`） | `ObjectLifecycle` DO（lease 付き `claimId` / `generation`） | `ABSENT`, `PIN_REQUESTED`, `PINNING`, `PRESENT`, `RELEASE_PENDING`, `RELEASING`, `RELEASED`, `RETRYABLE` | 物理配置と実行者（`worker`: `r2` / `filebase_rpc`、`browser`: `filebase` / `kubo`）。解放には正本が発行した claim が必須 |

> **Worker 検証済み配信ドメイン**は特定の `Placement`（ストレージ）ではなく **`Link` 層** に属し、R2 と Filebase で等価に共有されます。直結・未検証ドメインのみストレージ間で排他に保ちます。

---

## 2. 非プリミティブ一覧（プリミティブへ昇格させないもの）

| 要素 | 分類 | 扱い・制約 |
| :--- | :--- | :--- |
| **動画サムネイル**（`?preview=1` / `derived/thumbnails/<digest>.webp`） | 派生表現 | 親 `Object` に従属する。独立した `Link` や `Placement` を持たない |
| **Delivery KV**（`CIVIDGE_KV`） | 射影 (Projection) | 破棄可能な配信用射影。公開 GET は 1 回だけ照会するが、正本にはしない |
| **`localStorage`** | 設定・表示キャッシュ | 接続情報・UI 設定・前回観測の表示キャッシュのみ。存在証明や解放判断に使わない |
| **FIFO** | ポリシー | 解放候補を選ぶだけ。解放権限を持たない |
| **公開ゲートウェイ / `GatewayConfig`**（`config:ipfs_gateways`） | 取得経路設定 | CID の読み出し候補順序のみ。`Placement` や Kubo RPC ノードではない |
| **`/r/<full-public-host>/<filename>`** | 輸送・WAF 境界 | 静的リレーの識別経路（フルホスト名完全一致のみ）。短縮名特例を持たず、`Link` 識別子の一部ではない |
| **互換性プローブ結果**（`classifyRelayProbe`） | 応答事実の分類 | HTTP 応答 URL と `X-Cividge-Relay-Host` で `static_relay` / `worker_direct` / `none` を判定。ドメイン末尾列挙を持たない |
| **漂流チェック結果**（`DRIFT_AVAILABILITY`） | 観測 (Observation) | `AVAILABLE` / `NOT_FOUND_FROM_CHECKED_GATEWAYS` / `UNAVAILABLE`。ライフサイクル状態を変更しない |
| **ブラウザ内プレビューキャッシュ** | 表示キャッシュ | 再生成可能なサムネイルキャッシュ。失敗しても本体や一覧状態を変えない |
| **エッジ / ブラウザキャッシュ** | 最適化 | 配信高速化のみ。`Link` の存在証明・公開権限にならない |

---

## 3. 新プリミティブ審査ログ

| 日付 | 提案プリミティブ | 既存 3 プリミティブで表現できない理由 | 決定 |
| :--- | :--- | :--- | :--- |
| — | （なし） | — | 閉じた 3 プリミティブ（`Object` / `Link` / `Placement`）を維持 |

> **追加ルール**: 4 つ目のプリミティブを追加する場合は、既存 3 つ＋派生表現／射影／ポリシーでは表現不能であることをこの表に 1 行で記録してから実装する。
