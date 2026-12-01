Bu proje, Claude Code oturumları sona erdiğinde yapılan işleri, alınan kararları ve bekleyen işleri otomatik olarak özetleyip günlük dosyalarına kaydeder. Yeni bir oturum açıldığında yakın geçmişteki kayıtları Claude Code'a aktararak önceki çalışmaya kaldığınız yerden devam etmenizi sağlar.

# Claude Code Session Memory

Claude Code için plugin gerektirmeyen, hook tabanlı otomatik session hafıza sistemi.

## Problem

Claude Code session'ları birbirinden bağımsız — yeni bir session açtığında önceki session'da ne yaptığını, hangi kararları aldığını, hangi dosyaları değiştirdiğini bilmiyor. Her session başında context'i tekrar anlatman gerekiyor.

## Çözüm

Bu sistem Claude Code'un built-in **hooks** mekanizmasını kullanarak:

1. **Session kapandığında** transcript'i okur, Claude Haiku ile özetler ve günlük log dosyasına yazar
2. **Yeni session açıldığında** son 2 günün loglarını otomatik context'e enjekte eder
3. **Her turn sonunda** transcript'in yedeğini alır (limit dolsa bile veri kaybı olmaz)
4. **CLAUDE.md** dosyasındaki session history bölümünü otomatik günceller (son 5 session)

Hiçbir external dependency, plugin, worker service veya veritabanı gerektirmez. Sadece Node.js (Claude Code zaten gerektiriyor) ve bir Anthropic API key.

## Akış

```
┌─────────────────────────────────────────────────────────┐
│                    SESSION AÇILIR                        │
│                                                         │
│  SessionStart hook tetiklenir                           │
│  → .claude/logs/ altından son 2 günün loglarını okur    │
│  → Context'e enjekte eder                               │
│  → Claude önceki session'ları biliyor artık              │
└────────────────────────┬────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────┐
│                   ÇALIŞMA DEVAM EDER                    │
│                                                         │
│  Stop hook (her turn sonunda)                           │
│  → Transcript'in yedeğini alır                          │
│  → .claude/logs/last-transcript.jsonl                   │
│  → Maliyet: sıfır (sadece dosya kopyası)                │
└────────────────────────┬────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────┐
│                   SESSION KAPANIR                        │
│                                                         │
│  SessionEnd hook tetiklenir                             │
│  → Transcript JSONL okunur (son 40 mesaj)               │
│  → Claude Haiku API ile Türkçe özet alınır              │
│  → .claude/logs/YYYY-MM-DD.md dosyasına append edilir   │
│  → CLAUDE.md session history bölümü güncellenir         │
└─────────────────────────────────────────────────────────┘
```

## Dosya Yapısı

```
~/.claude/
├── hooks/
│   └── session-end.mjs          ← özetleme scripti (global)
└── settings.json                ← hook konfigürasyonu (global)

projen/
├── CLAUDE.md                    ← session history bölümü otomatik güncellenir
└── .claude/
    └── logs/
        ├── 2026-04-12.md        ← günlük session logları
        ├── 2026-04-13.md
        ├── last-transcript.jsonl ← son transcript yedeği
        └── hook-errors.log      ← hata logları
```

## Kurulum

Claude Code'u aç ve aşağıdaki prompt'u yapıştır:

```
Bana bir session memory sistemi kur. Bu sistem her session kapanışında conversation'ı özetleyip log tutacak ve sonraki session'larda otomatik context sağlayacak.

Adım adım şunları yap:

1. ~/.claude/hooks/session-end.mjs oluştur (ESM format, shebang: #!/usr/bin/env node):
   - stdin'den hook input JSON'ını oku (session_id, transcript_path, cwd)
   - transcript_path'teki JSONL dosyasından son 40 mesajı parse et (human ve assistant türleri, her mesaj max 500 char)
   - Claude Haiku API'ye (claude-haiku-4-5-20251001) göndererek Türkçe özet al. Özet formatı: Yapılanlar, Kararlar, Bekleyen işler, Değişen dosyalar (bullet list)
   - Özeti {cwd}/.claude/logs/YYYY-MM-DD.md dosyasına append et (saat ve kısa session_id ile)
   - {cwd}/CLAUDE.md içinde <!-- SESSION_HISTORY_START --> ve <!-- SESSION_HISTORY_END --> marker'ları arasını güncelle (son 5 session)
   - Marker yoksa veya CLAUDE.md yoksa sessizce geç
   - API key için process.env.ANTHROPIC_API_KEY kullan
   - Tüm hataları {cwd}/.claude/logs/hook-errors.log'a yaz
   - Dosya bulunamazsa veya API hatası olursa sessizce exit 0 yap, session'ı bloklama

2. ~/.claude/settings.json dosyasındaki mevcut ayarları koru, sadece hooks bölümünü ekle veya merge et:
   - SessionStart hook: Son 2 günün loglarını oku, her dosyadan son 30 satır. Komut: ls -1t .claude/logs/*.md 2>/dev/null | head -2 | while read f; do echo "### $(basename $f .md)" && tail -30 "$f"; done
   - SessionEnd hook: ANTHROPIC_API_KEY=KEYI_BURAYA_YAZ node ~/.claude/hooks/session-end.mjs (timeout: 30)
   - Stop hook: Her turn sonunda transcript yedekle. Komut: cp "$CLAUDE_TRANSCRIPT_PATH" .claude/logs/last-transcript.jsonl 2>/dev/null || true

3. API key ayarı:
   - Bana "Anthropic API key'ini yapıştır" de ve bekle
   - Key'i alınca settings.json'daki SessionEnd komutuna inline olarak ekle (ANTHROPIC_API_KEY=sk-ant-... node ~/.claude/hooks/session-end.mjs formatında)
   - Key'i .zshrc'ye veya başka bir yere EKLEME — sadece settings.json'daki komutta kalsın

4. ~/.zshrc'ye ekle (zaten yoksa):
   export CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS=30000

5. Dizinleri oluştur: ~/.claude/hooks, .claude/logs

6. Kurulum bittikten sonra:
   - settings.json'ın JSON olarak valid olduğunu kontrol et
   - Script'i node --check ile syntax kontrol et
   - API key'i curl ile test et
   - Gerçek bir transcript ile hook'u test et
   - Test sonucunu göster

7. Eğer bu projede CLAUDE.md varsa sonuna ekle (yoksa oluşturma):

## Session History

<!-- SESSION_HISTORY_START -->
<!-- SESSION_HISTORY_END -->
```

### Gereksinimler

- Claude Code (Node.js zaten dahil)
- Anthropic API key → [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys)

### Kurulum Sonrası Test

```bash
# Claude Code'u aç
claude

# Birkaç mesaj yaz, sonra kapat
/exit

# Log oluştu mu kontrol et
cat .claude/logs/$(date +%Y-%m-%d).md

# Hata var mı kontrol et
cat .claude/logs/hook-errors.log
```

## Maliyet

| Ne | Ne zaman | Token | API maliyeti |
|---|---|---|---|
| SessionStart | Session açılışı (1 kere) | ~1500 (context'e girer) | $0 |
| Stop hook | Her turn sonunda | 0 (dosya kopyası) | $0 |
| SessionEnd | Session kapanışı (1 kere) | ~5500 input + ~500 output | ~$0.006 |

Günde 5 session = **~$0.03/gün**, ayda **~$0.90**.

## Log Formatı

Her session kapanışında şu formatta özet yazılır:

```markdown
## 14:30 — session abc12345

**Yapılanlar:**
- BookingFlow.tsx refactor edildi, state useReducer'a taşındı
- WhatsApp webhook duplicate message bug'ı fixlendi

**Kararlar:**
- Appointment slotları 30dk aralıklarla gösterilecek

**Bekleyen işler:**
- BookingConfirmation componenti güncellenmedi

**Değişen dosyalar:**
- src/components/BookingFlow.tsx
- src/api/webhook.ts
```

## claude-mem vs Bu Sistem

| Kriter | claude-mem | Bu sistem |
|---|---|---|
| Dependency | Bun, SQLite, Express, worker service | Sadece Node.js |
| Karmaşıklık | 5 hook, MCP, web UI, 45K+ star repo | 2 hook, 1 script, ~150 satır |
| Storage | SQLite + Chroma DB | Markdown dosyalar |
| Kurulum | Plugin marketplace + config | Tek prompt, 5 dakika |
| Bakım | Worker service yönetimi | Kur unut |
| Okunabilirlik | Web UI gerekiyor | `cat .claude/logs/today.md` |
| Maliyet | Claude API (observer AI) | Haiku ~$0.006/session |
| Stabilite | Windows/Bun sorunları yaygın | Platform bağımsız |

## Sınırlamalar

- **Compact yakalamıyor:** `/compact` sırasında değil, session kapanışında çalışır
- **UTC tarih:** Log dosyası UTC tarihine göre isimlendirilir (gece yarısı civarı session'larda bir önceki güne yazılabilir)
- **CLAUDE.md gerekli:** Session history güncellemesi için CLAUDE.md'de marker'lar olmalı — yoksa sadece günlük log yazılır
- **API key gerekli:** Claude Code OAuth ile çalışsa bile hook için ayrı API key lazım

## Sorun Giderme

**Log dosyası oluşmuyor:**
```bash
cat .claude/logs/hook-errors.log
```

**API key hatası (401):**
```bash
curl -s -H "x-api-key: KEYIN" -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  https://api.anthropic.com/v1/messages \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":10,"messages":[{"role":"user","content":"test"}]}'
```

**Hook timeout:**
```bash
export CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS=60000
```

**Auth conflict (OAuth + API key çakışması):**
API key'i `.zshrc`'ye değil, sadece `settings.json`'daki hook komutuna inline yaz.

## Lisans

MIT
