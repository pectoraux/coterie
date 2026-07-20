'use client'

import { useEffect, useState } from 'react'
import { useApp, api } from '@/lib/store'
import { DesktopHeader } from '@/components/app-shell'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { fmtMoney, timeAgo } from '@/lib/domain'
import { toast } from 'sonner'
import type { Wallet as WalletT, Transaction, AppConfig } from '@/lib/types'
import {
  Wallet, ArrowDownToLine, ArrowUpFromLine, Lock, Coins, ShieldCheck,
  CheckCircle2, Loader2, Link2, Copy, Layers, GitBranch, Zap,
} from 'lucide-react'
import { cn } from '@/lib/utils'

const METHODS = [
  { id: 'stripe', label: 'Stripe' },
  { id: 'paypal', label: 'PayPal' },
  { id: 'flutterwave', label: 'Flutterwave' },
  { id: 'paystack', label: 'Paystack' },
  { id: 'momo', label: 'Mobile Money' },
  { id: 'bank', label: 'Bank Transfer' },
]

const CURRENCIES = ['tUSD', 'tEUR', 'tGHS', 'tNGN', 'tKES']

export function WalletView() {
  const { refreshKey, bumpRefresh } = useApp()
  const [wallet, setWallet] = useState<WalletT | null>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [txs, setTxs] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [dialog, setDialog] = useState<null | { action: 'deposit' | 'withdraw' }>(null)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('stripe')
  const [processing, setProcessing] = useState(false)
  const [pipeline, setPipeline] = useState<string[]>([])

  useEffect(() => {
    Promise.all([
      api<{ wallet: WalletT; config: AppConfig }>('/api/wallet'),
      api<{ transactions: Transaction[] }>('/api/transactions'),
    ]).then(([w, t]) => {
      setWallet(w.wallet)
      setConfig(w.config)
      setTxs(t.transactions)
    }).finally(() => setLoading(false))
  }, [refreshKey])

  const runPipeline = async () => {
    if (!dialog) return
    const amt = parseFloat(amount)
    if (!amt || amt <= 0) return toast.error('Enter a valid amount')
    setProcessing(true)
    const steps = ['Funds reserved', 'Business validation', 'Blockchain transfer', 'Confirmation', 'Finalize']
    for (let i = 0; i < steps.length; i++) {
      setPipeline(steps.slice(0, i + 1))
      await new Promise((r) => setTimeout(r, 420))
    }
    try {
      await api('/api/wallet', {
        method: 'POST',
        body: JSON.stringify({ action: dialog.action, amount: amt, method }),
      })
      toast.success(dialog.action === 'deposit' ? `${fmtMoney(amt, wallet?.currency)} minted as Twin Tokens` : `Withdrawal of ${fmtMoney(amt, wallet?.currency)} processing`)
      setDialog(null)
      setAmount('')
      setPipeline([])
      bumpRefresh()
    } catch (e: unknown) {
      toast.error((e as Error).message)
      setPipeline([])
    } finally {
      setProcessing(false)
    }
  }

  const txIcon = (type: string) => {
    if (type === 'deposit') return <ArrowDownToLine className="h-4 w-4 text-emerald-500" />
    if (type === 'withdraw') return <ArrowUpFromLine className="h-4 w-4 text-rose-500" />
    if (type === 'payout' || type === 'upkeep') return <ArrowDownToLine className="h-4 w-4 text-emerald-500" />
    return <Coins className="h-4 w-4 text-muted-foreground" />
  }

  return (
    <>
      <DesktopHeader title="Wallet" subtitle="Twin Token balances — fiat without the blockchain complexity" />
      <div className="px-4 md:px-6 lg:px-8 py-5 max-w-4xl mx-auto space-y-5">
        {/* Balance card */}
        <Card className="relative overflow-hidden p-0 border-0">
          <div className="absolute inset-0 bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950" />
          <div className="absolute inset-0 bg-grid opacity-20" />
          <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-gold/20 blur-3xl" />
          <div className="relative p-6 text-primary-foreground">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-100/80 text-sm">
                <Wallet className="h-4 w-4" /> Total Balance
              </div>
              <Badge className="bg-gold/20 text-gold border-gold/30">{wallet?.currency || 'tUSD'}</Badge>
            </div>
            <div className="mt-2 text-4xl font-bold tracking-tight">
              {loading ? '—' : fmtMoney(wallet?.balance || 0, wallet?.currency)}
            </div>
            <div className="mt-1 text-xs text-emerald-100/60">
              ≈ fiat-backed Twin Tokens · 1:1 with {wallet?.currency?.replace('t', '') || 'USD'}
            </div>

            <div className="mt-5 flex gap-2">
              <Button onClick={() => setDialog({ action: 'deposit' })} className="bg-gold text-gold-foreground hover:bg-gold/90">
                <ArrowDownToLine className="h-4 w-4" /> Deposit
              </Button>
              <Button onClick={() => setDialog({ action: 'withdraw' })} variant="secondary" className="bg-white/15 text-white hover:bg-white/25 border-0">
                <ArrowUpFromLine className="h-4 w-4" /> Withdraw
              </Button>
            </div>
          </div>
        </Card>

        {/* Sub balances + fee split */}
        <div className="grid sm:grid-cols-2 gap-4">
          <Card className="p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Lock className="h-4 w-4" /> Locked in Treasury
            </div>
            <div className="mt-1 text-2xl font-semibold">{loading ? '—' : fmtMoney(wallet?.lockedReserve || 0, wallet?.currency)}</div>
            <p className="text-xs text-muted-foreground mt-1">Escrow & reserve from yearly subscriptions. Released monthly as payouts.</p>
          </Card>
          <Card className="p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <ArrowDownToLine className="h-4 w-4" /> Pending Payout
            </div>
            <div className="mt-1 text-2xl font-semibold">{loading ? '—' : fmtMoney(wallet?.pendingPayout || 0, wallet?.currency)}</div>
            <p className="text-xs text-muted-foreground mt-1">Unlocked by monthly ratings & verified meetings.</p>
          </Card>
        </div>

        {/* Upkeep split */}
        {config && (
          <Card className="p-5">
            <div className="flex items-center gap-2 mb-3">
              <GitBranch className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-sm">Payment Split (per subscription)</h3>
              <Badge variant="secondary" className="ml-auto text-[10px]">Admin-configured</Badge>
            </div>
            <div className="space-y-3">
              <SplitRow label="Partner Upkeep (withdrawable)" pct={config.upkeepPct} color="bg-emerald-500" />
              <SplitRow label="Platform Fee" pct={config.platformFeePct} color="bg-gold" />
              <SplitRow label="Reserve" pct={config.reservePct} color="bg-blue-500" />
              <SplitRow label="Escrow" pct={config.escrowPct} color="bg-purple-500" />
            </div>
            <p className="text-[11px] text-muted-foreground mt-3">
              Every payment is divided atomically. Upkeep becomes withdrawable instantly; the rest is governed by rating-based payout rules.
            </p>
          </Card>
        )}

        {/* Blockchain */}
        <Card className="p-5">
          <div className="flex items-center gap-2 mb-3">
            <Layers className="h-4 w-4 text-primary" />
            <h3 className="font-semibold text-sm">Blockchain Layer (abstracted)</h3>
          </div>
          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-xs text-muted-foreground mb-1">Network</div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{config?.blockchain || 'Stellar'}</Badge>
                <span className="text-[11px] text-muted-foreground">Future: Ethereum, Polygon, BNB, Base, Solana</span>
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-1">Wallet Address</div>
              <button
                onClick={() => { navigator.clipboard.writeText(wallet?.walletAddress || ''); toast.success('Address copied') }}
                aria-label={`Copy wallet address ${wallet?.walletAddress || ''}`}
                className="flex items-center gap-2 text-xs font-mono bg-muted/50 rounded px-2 py-1.5 w-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="truncate flex-1 text-left">{wallet?.walletAddress?.slice(0, 20)}…{wallet?.walletAddress?.slice(-8)}</span>
                <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-500/5 border border-emerald-500/15 p-3 text-[11px] text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>Wallets are created automatically at signup. Standard users never see blockchain — balances appear as ordinary fiat.</span>
          </div>
        </Card>

        {/* Transactions */}
        <Tabs defaultValue="all">
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="in">Incoming</TabsTrigger>
            <TabsTrigger value="out">Outgoing</TabsTrigger>
          </TabsList>
          <TabsContent value="all" className="mt-3 space-y-2">
            <TxList txs={txs} filter="all" txIcon={txIcon} />
          </TabsContent>
          <TabsContent value="in" className="mt-3 space-y-2">
            <TxList txs={txs} filter="in" txIcon={txIcon} />
          </TabsContent>
          <TabsContent value="out" className="mt-3 space-y-2">
            <TxList txs={txs} filter="out" txIcon={txIcon} />
          </TabsContent>
        </Tabs>
      </div>

      {/* Deposit / Withdraw dialog with atomic pipeline */}
      <Dialog open={!!dialog} onOpenChange={(o) => { if (!o && !processing) { setDialog(null); setPipeline([]) } }}>
        <DialogContent>
          {pipeline.length === 0 ? (
            <>
              <DialogHeader>
                <DialogTitle>{dialog?.action === 'deposit' ? 'Deposit funds' : 'Withdraw funds'}</DialogTitle>
                <DialogDescription>
                  {dialog?.action === 'deposit'
                    ? 'Fiat enters the treasury, Twin Tokens are minted, and your wallet is credited — atomically.'
                    : 'Twin Tokens are burned, the treasury releases fiat, and you receive it — atomically. If any step fails, everything rolls back.'}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wallet-amount">Amount ({wallet?.currency})</Label>
                  <Input id="wallet-amount" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className="h-11 text-lg" />
                  <div className="flex gap-1.5">
                    {[50, 100, 500, 1000].map((v) => (
                      <Button key={v} type="button" variant="outline" size="sm" className="text-xs" aria-label={`Set amount to ${v}`} onClick={() => setAmount(String(v))}>{v}</Button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label id="wallet-method-label">{dialog?.action === 'deposit' ? 'Payment method' : 'Payout method'}</Label>
                  <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby="wallet-method-label">
                    {METHODS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={method === m.id}
                        onClick={() => setMethod(m.id)}
                        className={cn('rounded-lg border px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', method === m.id ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/40')}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setDialog(null)} disabled={processing}>Cancel</Button>
                <Button onClick={runPipeline} disabled={processing}>
                  {dialog?.action === 'deposit' ? <ArrowDownToLine className="h-4 w-4" /> : <ArrowUpFromLine className="h-4 w-4" />}
                  {dialog?.action === 'deposit' ? 'Deposit' : 'Withdraw'}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <div className="py-4 space-y-4">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Processing atomic intent
                </DialogTitle>
                <DialogDescription>
                  {fmtMoney(parseFloat(amount), wallet?.currency)} · {method}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2.5">
                {['Funds reserved', 'Business validation', 'Blockchain transfer', 'Confirmation', 'Finalize'].map((step, i) => {
                  const done = pipeline.length > i
                  const active = pipeline.length === i
                  return (
                    <div key={step} className={cn('flex items-center gap-3 rounded-lg border p-3 transition-all', done ? 'border-emerald-500/30 bg-emerald-500/5' : active ? 'border-primary' : 'border-border opacity-50')}>
                      {done ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : active ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <div className="h-4 w-4 rounded-full border-2 border-muted" />}
                      <span className="text-sm">{step}</span>
                      {done && i === 4 && <Badge className="ml-auto text-[10px] bg-emerald-500/15 text-emerald-600">Immutable</Badge>}
                    </div>
                  )
                })}
              </div>
              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                <Zap className="h-3 w-3" /> Saga · Outbox · Event Sourcing · Idempotent — no partial transactions possible.
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function SplitRow({ label, pct, color }: { label: string; pct: number; color: string }) {
  return (
    <div>
      <div className="flex items-center justify-between text-sm mb-1">
        <span>{label}</span>
        <span className="font-semibold">{pct}%</span>
      </div>
      <Progress value={pct} className="h-2" />
    </div>
  )
}

function TxList({ txs, filter, txIcon }: { txs: Transaction[]; filter: 'all' | 'in' | 'out'; txIcon: (t: string) => React.ReactNode }) {
  const filtered = txs.filter((t) => {
    if (filter === 'all') return true
    if (filter === 'in') return t.amount > 0
    return t.amount < 0
  })
  if (filtered.length === 0)
    return <div className="text-center py-10 text-muted-foreground text-sm">No transactions yet.</div>
  return (
    <>
      {filtered.map((t) => (
        <Card key={t.id} className="p-3 flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted/50">{txIcon(t.type)}</div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium truncate capitalize">{t.description || t.type}</div>
            <div className="text-[11px] text-muted-foreground flex items-center gap-2">
              {timeAgo(t.createdAt)} · <span className="capitalize">{t.type}</span>
              {t.blockchainHash && <span className="inline-flex items-center gap-0.5"><Link2 className="h-3 w-3" /> {t.blockchainHash.slice(0, 8)}…</span>}
            </div>
          </div>
          <div className={cn('text-sm font-semibold', t.amount > 0 ? 'text-emerald-600' : 'text-foreground')}>
            {t.amount > 0 ? '+' : ''}{fmtMoney(t.amount, t.currency)}
          </div>
        </Card>
      ))}
    </>
  )
}
