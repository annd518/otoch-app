# ОТОЧ — App Store / Google Play-ийн тайлбар ба нууцлалын маягт (ТӨСӨЛ)

> **ТӨСӨЛ.** Маркетингийн хэллэгийг эзэмшигч, нууцлалын маягтын хариултыг эрх зүйч баталгаажуулна. Өгөгдлийн хариултуудыг 2026-10-13-ны кодоос тулгасан. Нарийвчилсан тайлбар: [privacy-policy-draft.md](privacy-policy-draft.md).
> Тэмдэгтийн тоо хязгаартай талбаруудын урт хаалтад бичигдсэн бөгөөд хязгаарт багтсаныг шалгасан.
> Эмнэлзүйн үр дүн амласан хэллэг ашиглахгүй ("эмчилнэ", "эдгээнэ" гэх мэт). Яаралтай тусламж биш гэдгийг заавал дурдана.

## 1. App Store (iOS)

| Талбар | Хязгаар | Төсөл |
|---|---|---|
| Name | 30 | ОТОЧ – Сувилагч дуудах (22) |
| Subtitle | 30 | Гэрээр сувилахуйн тусламж (25) |
| Promotional text | 170 | Ахмад настан, өвчтөн, хэвтрийн хүнд зориулсан сувилахуйн тусламжийг гэрт нь. Үйлчилгээ, цагаа сонгоод захиалаарай. (114) |
| Keywords | 100 | сувилагч,гэрийн сувилагч,тарилга,дусал,шарх,асаргаа,ахмад настан,хэвтрийн,эрүүл мэнд (84) |
| Category | — | Medical (үндсэн), Health & Fitness (туслах) |
| Age rating | — | App Store Connect-ийн насны асуулгаар тодорхойлно ("Medical or treatment information" асуултад "Infrequent/Mild"-аас дээш гэж хариулах магадлалтай). Үр дүнг эзэмшигч шалгана |
| Support URL | — | https://admin.otoch.app/support |
| Privacy Policy URL | — | https://admin.otoch.app/privacy |

**Description:**

> ОТОЧ бол гэрээр сувилагч дуудах апп. Ахмад настан, хагалгааны дараах, хэвтрийн болон гэртээ асаргаа шаардлагатай хүнд мэргэжлийн сувилагч очиж тусламж үзүүлнэ.
>
> Юу хийж болох вэ:
> • Амин үзүүлэлт хэмжих, тарилга, судсаар дусал, шархны арчилгаа, хэвтрийн өвчтөний асаргаа зэрэг 10 төрлийн үйлчилгээ
> • Үйлчилгээ, огноо, цагаа сонгож захиалах
> • Үйлчилгээний өмнө аюулгүй байдлын асуулга бөглөх, эмчийн заалтын зургийг илгээх
> • QPay-ээр төлбөрөө төлөх
> • Захиалгын явц, сувилагчийн мэдээлэл, үзлэгийн тайлангаа харах
>
> Таны мэдээллийг хамгаалагдсан холболтоор дамжуулж, зөвхөн үйлчилгээ үзүүлэхэд ашиглана.
>
> Анхааруулга: ОТОЧ бол яаралтай тусламжийн үйлчилгээ биш. Амь насанд аюултай нөхцөлд 103 руу залгана уу.
>
> «Нар Сарны Гэгээ» ХХК

**App Review Information → Sign-in required:**
- Утасны дугаар: [OTP_TEST_ACCOUNTS-ийн review дугаар, +976XXXXXXXX]
- Код: [6 оронтой тогтмол код]
- Тайлбар: "Login is by phone number + SMS code. Use the number above and enter the fixed code; no SMS is sent to this test number. Payments run against QPay sandbox / test mode; no real money moves."

**Export compliance:** апп зөвхөн HTTPS (стандарт шифрлэлт) ашигладаг тул `ITSAppUsesNonExemptEncryption = false`. Эзэмшигч 2026-12-01-нд баталсан. Хоёр аппын `app.json`-д `ios.config.usesNonExemptEncryption: false` гэж бичсэн.

### App Privacy ("nutrition label") — төсөл

**Data Used to Track You:** Үгүй. Tracking, зар сурталчилгаа, аналитик SDK байхгүй.

| Apple-ийн ангилал | Цуглуулдаг | Таны ID-тай холбоотой | Зорилго |
|---|---|---|---|
| Contact Info → Name | Тийм | Тийм | App Functionality |
| Contact Info → Phone Number | Тийм | Тийм | App Functionality |
| Contact Info → Physical Address | Тийм (үйлчилгээний хаяг) | Тийм | App Functionality |
| Health & Fitness → Health | Тийм (өвчний түүх, эм, амин үзүүлэлт, асуулгын хариулт) | Тийм | App Functionality |
| User Content → Photos | Тийм (эмчийн заалтын зураг) | Тийм | App Functionality |
| User Content → Other | Тийм (захиалгын тэмдэглэл) | Тийм | App Functionality |
| Location → Precise Location | **[Шийдвэр]** Газрын зураг дээр гараар сонгосон координат. GPS ашигладаггүй | Тийм | App Functionality |
| Financial Info → Payment Info | **Үгүй.** Карт, банкны мэдээллийг QPay/банк боловсруулна. Бид зөвхөн дүн, төлөв хадгална | — | — |
| Purchases → Purchase History | Тийм (захиалга, төлбөрийн төлөв) | Тийм | App Functionality |
| Identifiers, Usage Data, Diagnostics | Үгүй | — | — |

## 2. Google Play

| Талбар | Хязгаар | Төсөл |
|---|---|---|
| App name | 30 | ОТОЧ – Сувилагч дуудах (22) |
| Short description | 80 | Гэрээр сувилагч дуудах: тарилга, дусал, шархны арчилгаа, асаргаа. (65) |
| Full description | 4000 | App Store-ийн Description-тэй ижил |
| Category | — | Medical |
| Contact email | — | [ ] |
| Privacy policy | — | https://admin.otoch.app/privacy |

**App content → App access:** "All or some functionality is restricted" → тест дугаар + код, App Store-тэй ижил тайлбар.

**Health apps declaration (Health apps form):** апп нь эрүүл мэндийн үйлчилгээ захиалах, эрүүл мэндийн мэдээлэл боловсруулах тул энэ маягтыг бөглөнө. [Ангиллыг эрх зүйч сонгоно]

### Data safety — төсөл

- **Data shared with third parties:** QPay (төлбөрийн дүн, нэхэмжлэх). Үйлчилгээ үзүүлэгч (hosting, storage, SMS) нь Google-ийн тодорхойлолтоор "service provider" бөгөөд "sharing"-д тооцогдохгүй. [Эрх зүйч баталгаажуулна]
- **Data encrypted in transit:** Тийм (HTTPS)
- **Users can request deletion:** Тийм. Хүсэлтийн арга: апп [UI нэмэгдсэний дараа] болон [и-мэйл / вэб хаяг]
- **Collected data:**

| Ангилал → төрөл | Заавал | Зорилго |
|---|---|---|
| Personal info → Name | Тийм | App functionality, Account management |
| Personal info → Phone number | Тийм | Account management |
| Personal info → Address | Тийм | App functionality |
| Health and fitness → Health info | Тийм | App functionality |
| Photos and videos → Photos | Үгүй (зарим үйлчилгээнд л заавал) | App functionality |
| Location → Precise location | [Шийдвэр: гараар сонгосон координат] | App functionality |
| Financial info → Purchase history | Тийм | App functionality |
| App activity, Device IDs, Diagnostics | Цуглуулдаггүй | — |

## 3. Store-д шаардлагатай материал (үлдсэн)

| Юу | Төлөв |
|---|---|
| Апп икон 1024×1024 (iOS), 512×512 (Play) | [Дизайнер] Одоогийн `App/assets/images/icon.png`-ийг шалгана |
| Screenshot: iPhone 6.9", 6.5", iPad 13" (`supportsTablet: true` тул) | [ ] |
| Screenshot: Android phone, 7" ба 10" tablet (сонголттой) | [ ] |
| Play feature graphic 1024×500 | [ ] |
| Нууцлалын бодлогын нийтийн URL | [ ] privacy-policy-draft.md-ээс |
| Апп дотор аккаунт устгах | **Дутуу.** API бэлэн, UI алга (App Store-д гаргахад заавал) |
