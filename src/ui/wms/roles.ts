/**
 * WMS のメニューと権限（右上のログイン切り替え）。
 * 本物の WMS も「誰がどの画面を開けるか」をユーザーごとに決めている（事務は出荷、リーダーは作業、荷主は自社の在庫だけ）。
 */
import type { ScreenTab, Viewer } from '../../game/store'

export type RoleKind = Viewer['kind']

export const ROLE: Record<RoleKind, { name: string; user: string; icon: string; sees: string; cannot: string }> = {
  owner: { name: '社長（管理者）', user: 'admin', icon: '👔', sees: '倉庫の 3D・お金・人材・WMS の全部の画面', cannot: '（全部見える）' },
  office: { name: '事務所・出荷担当', user: 'office01', icon: '🖥️', sees: '事務所の PC の WMS：要対応（取込エラー・取消・在庫差異の承認）・入荷予定・受注・送り状・在庫・マスタ', cannot: 'お金・人の採用・ユーザー権限の設定・時間分析' },
  leader: { name: '現場リーダー', user: 'leader01', icon: '🦺', sees: 'WMS の作業進捗・ピッキングリスト・在庫・時間分析', cannot: 'お金・荷主の単価・送り状の発行・データ連携の設定' },
  worker: { name: '作業員', user: 'HT', icon: '📟', sees: '自分のハンディ端末の画面だけ（次に行く棚・取る物・数）', cannot: 'PC の WMS 画面・ほかの人の作業・お金' },
  client: { name: '荷主', user: 'client', icon: '🏢', sees: '荷主ポータル：自分の会社の在庫・入荷予定・出荷状況・請求', cannot: 'ほかの荷主のデータ・倉庫の中の作業・作業員' },
  carrier: { name: '運送会社', user: 'carrier', icon: '🚚', sees: '集荷予定と、倉庫から届いた出荷データ（送り状番号）', cannot: '在庫・注文の中身・荷主の情報' },
}

export type MenuItem = { id: ScreenTab; code: string; label: string; icon: string; desc: string }
export type MenuGroup = { name: string; items: MenuItem[] }

export const MENU: MenuGroup[] = [
  {
    name: 'トップ',
    items: [
      { id: 'home', code: 'TOP000', label: 'ダッシュボード', icon: '🏠', desc: '今日の入荷・出荷・作業の全体' },
      { id: 'tasks', code: 'TOP010', label: '要対応（例外・承認）', icon: '🗂️', desc: '流れが止まった時の事務所の仕事：取込エラー・取消依頼・在庫差異の承認・送り状エラー' },
    ],
  },
  {
    name: '入荷管理',
    items: [
      { id: 'inbound', code: 'NYK010', label: '入荷予定・検品実績', icon: '📥', desc: '荷主から届いた入荷予定（ASN）と、検品で数えた数の照合' },
      { id: 'putplan', code: 'NYK020', label: '入庫指示（ロケ指示）', icon: '🧭', desc: '届く商品をどの棚に入れるか、事務所が決めて作業員のハンディに出す' },
    ],
  },
  {
    name: '在庫管理',
    items: [
      { id: 'stock', code: 'ZIK010', label: '在庫照会', icon: '📦', desc: '棚番・商品・JAN で在庫を探す' },
      { id: 'locs', code: 'ZIK020', label: 'ロケーション一覧', icon: '🗄️', desc: '棚（ロケーション）ごとの使用状況・空き' },
    ],
  },
  {
    name: '出荷管理',
    items: [
      { id: 'outbound', code: 'SYK010', label: '受注一覧・引当', icon: '📤', desc: '受注 → 引当 → ピッキング → 梱包 → 出荷の状態' },
      { id: 'picklist', code: 'SYK020', label: 'ピッキングリスト', icon: '📝', desc: '作業員に渡している「どの棚から何を何個」の指示' },
      { id: 'shipping', code: 'SYK030', label: '送り状・出荷確定', icon: '🏷️', desc: '送り状（追跡番号）と、運送会社への出荷データ' },
    ],
  },
  {
    name: '作業管理',
    items: [
      { id: 'work', code: 'SGY010', label: '作業進捗', icon: '👷', desc: '作業員ごとの今の作業とハンディの画面' },
      { id: 'time', code: 'SGY020', label: '作業時間分析', icon: '⏱️', desc: 'どこで時間がかかっているか' },
    ],
  },
  {
    name: 'お金',
    items: [{ id: 'profit', code: 'SEI010', label: '荷主別の採算', icon: '💴', desc: '荷主ごとの 売上・費用・もうけ と、請求の内訳' }],
  },
  { name: '照会', items: [{ id: 'trace', code: 'SHK010', label: '出荷追跡', icon: '🔍', desc: '1 つの荷物の道のり（受注から出荷まで）' }] },
  {
    name: 'マスタ',
    items: [
      { id: 'items', code: 'MST010', label: '商品マスタ', icon: '🏷️', desc: '商品のコード・JAN・入数・期限管理' },
      { id: 'clients', code: 'MST020', label: '荷主マスタ', icon: '🏢', desc: '荷主ごとの契約・単価・支払条件' },
    ],
  },
  {
    name: 'システム',
    items: [
      { id: 'links', code: 'SYS010', label: 'データ連携', icon: '🔗', desc: 'WMS と外のシステムの間を流れるデータ' },
      { id: 'log', code: 'SYS020', label: '操作履歴', icon: '🧾', desc: 'スキャン 1 回・データ 1 通ごとの記録' },
      { id: 'users', code: 'SYS030', label: 'ユーザー・権限', icon: '🔐', desc: '誰がどの画面を開けるか' },
    ],
  },
]

export const ALL_ITEMS: MenuItem[] = MENU.flatMap((g) => g.items)

/** 画面ごとに開ける人 */
export const ACCESS: Record<'owner' | 'office' | 'leader', ScreenTab[]> = {
  owner: ALL_ITEMS.map((i) => i.id),
  office: ['home', 'tasks', 'inbound', 'putplan', 'stock', 'locs', 'outbound', 'picklist', 'shipping', 'trace', 'items', 'clients', 'links', 'log'],
  leader: ['home', 'tasks', 'inbound', 'putplan', 'stock', 'locs', 'outbound', 'picklist', 'work', 'time', 'trace', 'log'],
}

export function canOpen(v: Viewer, tab: ScreenTab): boolean {
  if (v.kind === 'owner' || v.kind === 'office' || v.kind === 'leader') return ACCESS[v.kind].includes(tab)
  return false
}
