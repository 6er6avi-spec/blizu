import type { Language } from "./lib";

const translated = `
Уведомления по электронной почте|Email notifications|Obavještenja putem e-pošte
Загружаем настройки…|Loading settings…|Učitavanje podešavanja…
Не удалось загрузить настройки уведомлений.|Could not load notification settings.|Nije moguće učitati podešavanja obavještenja.
Настройки уведомлений сохранены.|Notification settings saved.|Podešavanja obavještenja su sačuvana.
Письма о новых сообщениях|Emails about new messages|E-poruke o novim porukama
Получать email, если вам написали в Blizu. Письма не отправляются, пока вы открыли этот диалог.|Receive an email when someone messages you on Blizu. Emails are paused while you have this conversation open.|Primajte e-poruku kada vam neko pošalje poruku na Blizu. E-poruke se ne šalju dok je ovaj razgovor otvoren.
Зона обслуживания|Service area|Područje pružanja usluga
Выбрать города|Choose cities|Izaberite gradove
Всё побережье|The entire coast|Cijela obala
Онлайн|Online|Online
Услуга на расстоянии. Объявление найдут в любом городе.|A remote service. The listing appears in searches for any city.|Usluga na daljinu. Oglas se prikazuje u pretrazi za svaki grad.
Услуга доступна по всей Черногории.|Service is available throughout Montenegro.|Usluga je dostupna širom Crne Gore.
В зону автоматически включены города и населённые пункты побережья.|Coastal cities and towns are included automatically.|Primorski gradovi i naselja su automatski uključeni.
Можно выбрать несколько городов.|You can select multiple cities.|Možete izabrati više gradova.
Перейти к содержимому|Skip to content|Pređi na sadržaj
Основная навигация|Main navigation|Glavna navigacija
Заявки|Requests|Zahtjevi
Избранное|Favorites|Omiljeno
Убрали из избранного|Removed from favorites|Uklonjeno iz omiljenog
Сохранено на этом устройстве|Saved on this device|Sačuvano na ovom uređaju
Уведомления|Notifications|Obavještenja
Меню аккаунта|Account menu|Meni naloga
Оператор|Operator|Operater
Арбитр|Arbitrator|Arbitar
Исполнитель|Provider|Izvršilac
Заказчик|Customer|Naručilac
Участник Blizu|Blizu member|Član Blizu
 · Оператор| · Operator| · Operater
Личный кабинет|My account|Moj nalog
Панель оператора|Operator dashboard|Panel operatera
Мои заказы|My orders|Moje narudžbe
Вы вышли из аккаунта|You signed out|Odjavili ste se
Выйти|Sign out|Odjavi se
Очистить уведомления|Clear notifications|Obriši obavještenja
Здесь появятся отклики и новости ваших заказов.|Replies and updates on your orders will appear here.|Ovdje će se prikazivati ponude i novosti o narudžbama.
Добавить услугу|Add a listing|Dodaj oglas
Создать заявку|Post a request|Objavi zahtjev
Закрыть меню|Close menu|Zatvori meni
Открыть меню|Open menu|Otvori meni
Такой страницы нет|Page not found|Stranica nije pronađena
Но рядом наверняка найдётся что-то полезное.|Try exploring the marketplace.|Pogledajte šta je dostupno u katalogu.
На главную|Back to home|Na početnu
Ближе к людям.|Closer to people.|Bliže ljudima.
Ближе к дому.|Closer to home.|Bliže domu.
Услуги и товары|Services and goods|Usluge i proizvodi
Найти исполнителя|Find a provider|Pronađi izvršioca
Заказать доставку|Request delivery|Zatraži dostavu
Сделано для жизни в Черногории|Made for life in Montenegro|Napravljeno za život u Crnoj Gori
Договаривайтесь, помогайте друг другу,|Make arrangements and help each other,|Dogovarajte se, pomažite jedni drugima,
чувствуйте себя дома.|and feel at home.|i osjećajte se kao kod kuće.
Фотографии|Photos|Fotografije
Карточки с пометкой «Демо» содержат вымышленные данные|Listings marked Demo contain sample data|Oglasi označeni kao Demo sadrže probne podatke
Оплата напрямую между сторонами|Pay the other party directly|Plaćanje direktno između strana
Избранное перенесено в аккаунт|Favorites moved to your account|Omiljeni oglasi prenijeti su na vaš nalog
В личный кабинет|Back to my account|Nazad na moj nalog
ТО, ЧТО ПОНРАВИЛОСЬ|YOUR SAVED ITEMS|SAČUVANI OGLASI
На этом устройстве есть сохранённые предложения. Перенести их в ваш аккаунт?|Move the listings saved on this device to your account?|Prenijeti oglase sačuvane na ovom uređaju na vaš nalog?
Переносим…|Moving…|Prenosimo…
Перенести избранное|Move favorites|Prenesi omiljeno
Избранное сохранено на этом устройстве. Предложения доступны и без регистрации.|Your favorites are saved on this device. You can view them as a guest.|Omiljeni oglasi su sačuvani na ovom uređaju i dostupni su bez prijave.
Войти|Sign in|Prijavi se
Сохраните полезные контакты|Save useful listings|Sačuvajte korisne oglase
Нажимайте сердечко на карточках. Ваши находки останутся на этом устройстве.|Tap the heart to save a listing on this device.|Dodirnite srce da sačuvate oglas na ovom uređaju.
Войти в аккаунт|Sign in to your account|Prijavi se na nalog
Соберите своё избранное|Start saving favorites|Sačuvajte omiljene oglase
Нажимайте на сердечко у предложений, которые хотите сохранить.|Tap the heart on any listing you want to save.|Dodirnite srce na oglasu koji želite da sačuvate.
Найти что-нибудь полезное|Browse listings|Pregledaj oglase
Ваши сообщения|Your messages|Vaše poruke
Войдите, чтобы продолжить переписку.|Sign in to continue the conversation.|Prijavite se da nastavite razgovor.
Сообщения|Messages|Poruke
Пока нет сообщений|No messages yet|Još nema poruka
Откройте объявление и нажмите «Написать автору».|Open a listing and select Message the author.|Otvorite oglas i izaberite Piši autoru.
Все сообщения|All messages|Sve poruke
Переписка|Conversation|Razgovor
Сообщение|Message|Poruka
Отправить|Send|Pošalji
Написать автору|Message the author|Piši autoru
Открыть переписку|Open the chat|Otvori razgovor
Переписка по этому объявлению уже начата.|You already have a chat about this listing.|Već imate razgovor o ovom oglasu.
Ваше сообщение|Your message|Vaša poruka
Здравствуйте! Объявление ещё актуально?|Hello! Is this still available?|Zdravo! Da li je oglas još aktuelan?
Отправить сообщение|Send message|Pošalji poruku
Предложить сделку|Offer a deal|Predloži dogovor
Что нужно|What you need|Šta vam treba
Опишите задачу и что должно получиться|Describe the task and the result you expect|Opišite zadatak i očekivani rezultat
Срок|When|Rok
Цена|Price|Cijena
0, если без оплаты|0 if no payment|0 ako je bez plaćanja
Без оплаты|No payment|Bez plaćanja
Отправить автору|Send to the author|Pošalji autoru
Предложение сделки|Deal offer|Prijedlog dogovora
Ждёт ответа автора|Waiting for the author to reply|Čeka se odgovor autora
Автор подтвердил|The author confirmed|Autor je potvrdio
Автор отказался|The author declined|Autor je odbio
Предложение отозвано|The offer was withdrawn|Prijedlog je povučen
Подтвердить сделку|Confirm the deal|Potvrdi dogovor
Отказаться|Decline|Odbij
Отозвать предложение|Withdraw the offer|Povuci prijedlog
Открыть сделку|Open the deal|Otvori dogovor
Все категории|All categories|Sve kategorije
Дом и ремонт|Home and repairs|Dom i popravke
Домашняя еда|Homemade food|Domaća hrana
Авто|Cars|Auto
Красота|Beauty|Ljepota
Документы|Documents|Dokumenta
Магазины|Shops|Prodavnice
Помощь с заказами|Help with orders|Pomoć pri naručivanju
Все|All|Sve
Цена «от» не должна быть больше цены «до».|The minimum price must be below or equal to the maximum.|Najniža cijena mora biti manja od najviše ili jednaka njoj.
от {0}|from {0}|od {0}
до {0}|up to {0}|do {0}
С отметкой профиля|Verified profiles|Potvrđeni profili
Рейтинг от 4,5|Rating 4.5 or higher|Ocjena 4,5 ili viša
Точнее под вашу задачу|Refine results|Suzite pretragu
Стоимость в евро|Price in euros|Cijena u eurima
От|From|Od
Минимальная цена|Minimum price|Najniža cijena
До|To|Do
Максимальная цена|Maximum price|Najviša cijena
Укажите одну границу цены или обе.|Enter a minimum, maximum or both.|Unesite najnižu ili najvišu cijenu, ili obje.
Больше уверенности|Trust filters|Pouzdanost
Сбросить всё|Reset all|Poništi sve
Проще рассказать?|Need something specific?|Treba vam nešto posebno?
Опишите задачу. Исполнители сами предложат цену и время.|Describe the task. Providers will suggest a price and a time.|Opišite zadatak. Izvršioci će predložiti cijenu i termin.
Недавнее:|Recent:|Nedavno:
Например:|For example:|Na primjer:
Уборка|Cleaning|Čišćenje
Кондиционер|Air conditioning|Klima uređaj
Очистить историю поиска|Clear search history|Obriši istoriju pretrage
ПОЛЕЗНОЕ НА КАЖДЫЙ ДЕНЬ|EVERYDAY FINDS|ZA SVAKI DAN
Локальная версия|Local version|Lokalna verzija
Демо-каталог|Demo catalog|Demo katalog
Источник предложений|Listing source|Izvor oglasa
Фильтры каталога|Catalog filters|Filteri kataloga
Показывать|Sort by|Sortiraj
Вид каталога|Catalog view|Prikaz kataloga
Плитка|Grid|Mreža
Список|List|Lista
Убрать фильтр: {0}|Remove filter: {0}|Ukloni filter: {0}
Кажется, здесь пока тихо|No matching listings|Nema odgovarajućih oglasa
Попробуйте другой запрос, расширьте бюджет или расскажите о задаче — подходящие люди смогут откликнуться.|Try another search, raise your budget or post a request for providers to answer.|Pokušajte sa drugom pretragom, povećajte budžet ili objavite zahtjev.
Сбросить фильтры|Reset filters|Poništi filtere
Очистить фильтры|Clear filters|Ukloni filtere
Применённые фильтры|Applied filters|Primijenjeni filteri
Город в фильтрах каталога|City in catalog filters|Grad u filterima kataloga
Иллюстрация|Illustration|Ilustracija
Страницы каталога|Catalog pages|Stranice kataloga
Назад|Back|Nazad
Дальше|Next|Dalje
НЕ НУЖНО РАЗБИРАТЬСЯ ВО ВСЁМ САМОМУ|FIND HELP NEARBY|PRONAĐITE POMOĆ U BLIZINI
Нужна помощь с вашей задачей?|Need help with a task?|Treba vam pomoć?
Расскажите о ней. Исполнители предложат свои условия.|Describe what you need. Providers will send their offers.|Opišite šta vam treba. Izvršioci će poslati ponude.
Рассказать о задаче|Describe the task|Opiši zadatak
ПРОДОЛЖИТЕ, ГДЕ ОСТАНОВИЛИСЬ|PICK UP WHERE YOU LEFT OFF|NASTAVITE GDJE STE STALI
Вы недавно смотрели|Recently viewed|Nedavno pregledano
КОМУ-ТО ПРИГОДИТСЯ ВАШ ТАЛАНТ|PUT YOUR SKILLS TO WORK|PONUDITE SVOJE VJEŠTINE
Рядом нужна помощь|People nearby need help|U blizini je potrebna pomoć
Все заявки|All requests|Svi zahtjevi
Открыта|Open|Otvoren
По договорённости|Negotiable|Po dogovoru
Бесплатно|Free|Besplatno
Обмен|Exchange|Razmjena
Цена или условия|Price or terms|Cijena ili uslovi
Указать цену|Set a price|Navedi cijenu
отклик|reply|ponuda
отклика|replies|ponude
откликов|replies|ponuda
ПРОСТО. ПОНЯТНО. ПО-ЧЕЛОВЕЧЕСКИ.|HOW IT WORKS|KAKO FUNKCIONIŠE
Меньше забот.|Less hassle.|Manje brige.
Больше жизни.|More time to live.|Više života.
А если нужна доставка?|Need delivery?|Treba vam dostava?
Найдите или расскажите|Search or post a request|Pretražite ili objavite zahtjev
Выберите услугу в каталоге или создайте заявку с вашей задачей.|Choose a service in the catalog or post a request.|Izaberite uslugu iz kataloga ili objavite zahtjev.
Согласуйте детали|Agree on the details|Dogovorite detalje
Сравните отклики. Выберите исполнителя и зафиксируйте цену до начала работ.|Compare replies, choose a provider and agree on the price before work begins.|Uporedite ponude, izaberite izvršioca i dogovorite cijenu prije početka rada.
Сохраняйте спокойствие|Keep everything in one place|Držite sve na jednom mjestu
Переписка и статусы остаются в заказе. Если возник спор, можно обратиться к арбитру.|Messages and updates stay in the order. You can ask an arbitrator to resolve a dispute.|Poruke i statusi ostaju u narudžbi. U slučaju spora možete se obratiti arbitru.
С возвращением|Welcome back|Dobro došli ponovo
Будем ближе|Join Blizu|Pridružite se Blizu
Ваши заказы, любимые мастера и полезные находки — здесь.|Find your orders and favorites here.|Ovdje su vaše narudžbe i omiljeni oglasi.
Присоединяйтесь к своим людям в Черногории.|Connect with people in Montenegro.|Povežite se sa ljudima u Crnoj Gori.
Создать аккаунт|Create an account|Otvori nalog
Как к вам обращаться|What should we call you?|Kako da vam se obraćamo?
Ваше имя|Your name|Vaše ime
Ваш город|Your city|Vaš grad
Контакт для связи|Contact details|Kontakt
Будет доступен только второй стороне после согласования заказа.|Shared with the other party after an order is agreed.|Dostupno drugoj strani nakon dogovora o narudžbi.
Телефон или @telegram|Phone or @telegram|Telefon ili @telegram
Пароль|Password|Lozinka
Не меньше 10 символов.|At least 10 characters.|Najmanje 10 znakova.
Ваш пароль|Your password|Vaša lozinka
Подождите…|Please wait…|Sačekajte…
ПОЗНАКОМИТЬСЯ БЕЗ РЕГИСТРАЦИИ|TRY THE DEMO|ISPROBAJTE DEMO
Мастер|Provider|Majstor
Демонстрационные аккаунты и вымышленные данные.|Demo accounts and sample data.|Demo nalozi i probni podaci.
Предложение опубликовано|Listing published|Oglas je objavljen
Заявка создана. Ждём первые отклики!|Request posted. You’ll be notified of replies.|Zahtjev je objavljen. Dobićete obavještenje o ponudama.
Доставим то, чего не хватает|Request a delivery|Zatražite dostavu
Ваше предложение|Your listing|Vaš oglas
Что нужно сделать?|What do you need done?|Šta treba uraditi?
Добавьте ссылку — логисты рассчитают итоговую стоимость и сроки.|Add a link so providers can estimate the price and delivery time.|Dodajte link da bi izvršioci procijenili cijenu i rok dostave.
Расскажите чуть подробнее, чтобы быстрее найти своих людей.|Add enough detail for people to understand what you offer or need.|Dodajte detalje da bi drugi razumjeli šta nudite ili tražite.
Заявка|Request|Zahtjev
Доставка|Delivery|Dostava
Предложение|Listing|Oglas
Черновик сохранён в этой вкладке|Draft saved in this tab|Nacrt je sačuvan u ovoj kartici
Название предложения|Listing title|Naslov oglasa
Коротко о задаче|Request title|Naslov zahtjeva
Например, доставить кофемашину из Европы|For example, deliver an espresso machine from Europe|Na primjer, dostaviti aparat za kafu iz Evrope
Например, починить кондиционер в Шушани|For example, fix an air conditioner in Šušanj|Na primjer, popraviti klimu u Šušnju
Ссылка на товар|Product link|Link do proizvoda
Откуда доставить|Ships from|Mjesto polaska
Расскажите о своём предложении|Describe your listing|Opišite svoj oglas
Подробности|Details|Detalji
Что за товар, вес и размеры, удобный способ получения…|Product, weight, dimensions and pickup preference…|Proizvod, težina, dimenzije i način preuzimanja…
Что нужно сделать, когда удобно, что важно учесть…|What needs doing, when and anything else to know…|Šta treba uraditi, kada i šta treba uzeti u obzir…
Категория|Category|Kategorija
Город|City|Grad
Стоимость от, €|Starting price, €|Početna cijena, €
Бюджет, €|Budget, €|Budžet, €
Можно оставить 0 — обсудите в откликах.|Enter 0 to discuss the budget in replies.|Unesite 0 ako želite da o budžetu razgovarate kroz ponude.
За что|Price per|Cijena po
За услугу|Per service|Po usluzi
За час|Per hour|Po satu
За порцию|Per portion|Po porciji
За товар|Per item|Po proizvodu
За кг|Per kg|Po kilogramu
За консультацию|Per consultation|Po konsultaciji
Контакты в объявлении|Listing contact details|Kontakti u oglasu
Указывайте только те контакты, которые хотите показать всем посетителям.|Add only the contacts you want to make public.|Unesite samo kontakte koje želite javno prikazati.
Цена и сроки согласовываются до начала работы. Оплата — напрямую между сторонами, наличными при встрече.|Agree on the price and timing before work begins. Pay the other party directly in cash.|Dogovorite cijenu i rok prije početka rada. Plaćanje je direktno, gotovinom pri susretu.
Публикуем…|Publishing…|Objavljujemo…
Опубликовать предложение|Publish listing|Objavi oglas
Ваши дела — в одном месте|Your activity in one place|Sve vaše aktivnosti na jednom mjestu
Войдите, чтобы создавать заявки, договариваться и следить за заказами.|Sign in to post requests and manage your orders.|Prijavite se da objavite zahtjeve i pratite narudžbe.
Исполнитель выбран|Provider selected|Izvršilac je izabran
Закрыта|Closed|Zatvoren
Обсудим|Negotiable|Po dogovoru
бюджет|budget|budžet
стоимость|price|cijena
ПОМОЩЬ НАЧИНАЕТСЯ С ЗАПРОСА|REQUESTS FROM YOUR COMMUNITY|ZAHTJEVI IZ VAŠE ZAJEDNICE
Ищу исполнителя|Requests|Zahtjevi
У кого-то есть задача. У кого-то — свободное время и нужный навык.|Find tasks posted by local customers or ask for help with your own.|Pronađite zadatke lokalnih korisnika ili zatražite pomoć.
Поиск по заявкам|Search requests|Pretraži zahtjeve
Найти|Search|Pretraži
Услуги|Services|Usluge
Фильтры заявок|Request filters|Filteri zahtjeva
Категория заявок|Request category|Kategorija zahtjeva
Город заявок|Request city|Grad zahtjeva
Пока тихо|No results yet|Još nema rezultata
Попробуйте другой поисковый запрос или измените фильтры.|Try another search or change the filters.|Pokušajte sa drugom pretragom ili promijenite filtere.
Создайте первую заявку в этой категории — пусть нужные люди вас найдут.|Post the first request in this category.|Objavite prvi zahtjev u ovoj kategoriji.
Хорошие дела|Find the right|Pronađite pravu osobu
находят своих людей.|person for the task.|za zadatak.
Опишите задачу, сравните отклики и выберите человека, которому доверяете.|Describe the task, compare replies and choose a provider you trust.|Opišite zadatak, uporedite ponude i izaberite osobu kojoj vjerujete.
Цена до начала работы|Price agreed before work|Cijena prije početka rada
Контакты после выбора|Contact details after selection|Kontakti nakon izbora
Помощь при споре|Help with disputes|Pomoć u slučaju spora
Отклик отправлен. Заказчик получил уведомление.|Reply sent. The customer has been notified.|Ponuda je poslata. Naručilac je obaviješten.
Исполнитель выбран. Условия сохранены в заказе.|Provider selected. The terms are saved in your order.|Izvršilac je izabran. Uslovi su sačuvani u narudžbi.
Ищет исполнителя|Looking for a provider|Traži izvršioca
Заявка закрыта|Request closed|Zahtjev je zatvoren
Изменить заявку|Edit request|Izmijeni zahtjev
Закрыть заявку|Close request|Zatvori zahtjev
Закрыть заявку?|Close this request?|Zatvoriti zahtjev?
Заявка обновлена|Request updated|Zahtjev je ažuriran
Заявка закрыта.|The request is closed.|Zahtjev je zatvoren.
Она пропадёт из открытых, и откликнуться на неё будет нельзя. Те, кто уже откликнулся, получат уведомление. Открыть заявку снова не получится.|It will leave the open requests and nobody will be able to reply. People who have already replied will be notified. You won't be able to reopen it.|Nestaće iz otvorenih zahtjeva i niko više neće moći da se javi. Oni koji su se već javili dobiće obavještenje. Zahtjev nećete moći ponovo da otvorite.
Заявка уже закрыта.|This request is already closed.|Zahtjev je već zatvoren.
Выберите хотя бы один город.|Choose at least one town.|Izaberite bar jedan grad.
О задаче|About the task|O zadatku
Отправление:|Ships from:|Polazište:
Посмотреть товар|View product|Pogledaj proizvod
Отклики исполнителей|Provider replies|Ponude izvršilaca
Отклики|Replies|Ponude
Войдите, чтобы откликнуться или увидеть свой отклик.|Sign in to reply or see your reply.|Prijavite se da pošaljete ili pogledate ponudu.
Вам видны только ваши отклики. Полный список доступен автору заявки.|You can see your replies. The request author can see all replies.|Vidite svoje ponude. Autor zahtjeva vidi sve ponude.
Выбрать за|Choose for|Izaberi za
Первые отклики появятся здесь. Мы уведомим вас.|Replies will appear here. We’ll notify you when they arrive.|Ponude će stići ovdje. Obavijestićemo vas kada stignu.
Пока нет доступных откликов.|No replies yet.|Još nema ponuda.
БЮДЖЕТ ЗАКАЗЧИКА|CUSTOMER BUDGET|BUDŽET NARUČIOCA
Итоговая цена фиксируется при выборе отклика. Оплата — при личной встрече.|The final price is set when a reply is accepted. Pay in person.|Konačna cijena se potvrđuje izborom ponude. Plaćanje pri susretu.
Войти и откликнуться|Sign in and reply|Prijavi se i pošalji ponudu
Поможете с задачей?|Can you help?|Možete li pomoći?
Ваша цена, €|Your price, €|Vaša cijena, €
Итоговая стоимость|Total price|Ukupna cijena
Когда сможете|Your availability|Dostupni ste
Например, завтра после 14:00|For example, tomorrow after 2 pm|Na primjer, sjutra poslije 14:00
Как поможете, что входит в цену…|How you can help and what’s included…|Kako možete pomoći i šta cijena obuhvata…
Отправляем…|Sending…|Šaljemo…
Отправить отклик|Send a reply|Pošalji ponudu
Сравните предложения и выберите подходящее.|Compare replies and choose the best fit.|Uporedite ponude i izaberite odgovarajuću.
Ваш отклик отправлен. Ждём решения заказчика.|Your reply was sent. The customer will review it.|Vaša ponuda je poslata. Naručilac će je pregledati.
Набор исполнителей закрыт.|This request is no longer taking providers.|Izbor izvršilaca je završen.
По заявке уже выбран исполнитель.|A provider has already been selected.|Izvršilac je već izabran.
Откликаться могут аккаунты исполнителей.|Marketplace members can send replies.|Članovi platforme mogu slati ponude.
Из Telegram|From Telegram|Sa Telegrama
Убрать из избранного|Remove from favorites|Ukloni iz omiljenog
В избранное|Add to favorites|Dodaj u omiljeno
В избранном|Saved to favorites|Sačuvano u omiljenom
Местное предложение|Local listing|Lokalni oglas
оценок|ratings|ocjena
Скрыто оператором:|Hidden by an operator:|Sakrio operater:
Автор заблокирован. Предложение недоступно в каталоге.|The author is blocked. This listing is unavailable.|Autor je blokiran. Oglas nije dostupan.
Цена и связь с автором|Price and contact|Cijena i kontakt
Условия автора|Author’s terms|Uslovi autora
Стоимость от|Starting price|Početna cijena
Профиль с отметкой|Verified profile|Potvrđen profil
Автор объявления в Telegram|Telegram listing author|Autor oglasa na Telegramu
Местный исполнитель|Local provider|Lokalni izvršilac
Наличие и условия можно уточнить у автора в оригинальной публикации.|Ask about availability and terms in the original post.|Pitajte za dostupnost i uslove u originalnoj objavi.
Уточните наличие, цену или детали услуги в личном диалоге.|Ask about availability, the price or details in a private message.|Pitajte za dostupnost, cijenu ili detalje u privatnoj poruci.
Описание объявления|Listing description|Opis oglasa
Чем могу помочь|How I can help|Kako mogu pomoći
Публикация в @|Posted in @|Objavljeno u @
Оригинал объявления|Original listing|Originalni oglas
Модерация предложения|Listing moderation|Moderacija oglasa
Найдите человека, который поможет оформить заказ или разобраться с получением покупки.|Find someone who can help place an order or arrange pickup.|Pronađite osobu koja može pomoći oko naručivanja ili preuzimanja kupovine.
Пока нет предложений|No offers yet|Još nema ponuda
Опишите, с каким заказом нужна помощь. На заявку смогут откликнуться исполнители.|Describe the order you need help with and wait for replies.|Opišite za koju narudžbu vam treba pomoć i sačekajte ponude.
Объявления автора|Author’s listings|Oglasi autora
Пока нет объявлений|No listings yet|Još nema oglasa
Здесь будут видны активные предложения автора.|Active listings from this author will appear here.|Ovdje će biti prikazani aktivni oglasi autora.
Ваш город: {0}|Your city: {0}|Vaš grad: {0}
Города Черногории|Cities in Montenegro|Gradovi u Crnoj Gori
 · фото {0}| · photo {0}| · fotografija {0}
Предыдущее фото|Previous photo|Prethodna fotografija
Следующее фото|Next photo|Sljedeća fotografija
Фотографии объявления|Listing photos|Fotografije oglasa
Увеличить фото|Open enlarged photo|Otvori uvećanu fotografiju
Выбрать фото|Select a photo|Izaberi fotografiju
Показать фото {0}|Show photo {0}|Prikaži fotografiju {0}
Уменьшить масштаб|Zoom out|Smanji prikaz
Сбросить масштаб|Reset zoom|Vrati početni prikaz
Приблизить фото|Zoom in|Uvećaj fotografiju
blizu — на главную|blizu — home|blizu — početna
Загружаем…|Loading…|Učitavanje…
Не удалось загрузить данные|Couldn’t load the data|Podaci se ne mogu učitati
Попробовать снова|Try again|Pokušaj ponovo
Закрыть|Close|Zatvori
Фотографии: {0}|Photos: {0}|Fotografije: {0}
Предыдущее фото: {0}|Previous photo: {0}|Prethodna fotografija: {0}
Следующее фото: {0}|Next photo: {0}|Sljedeća fotografija: {0}
Цены в объявлении|See prices in the listing|Cijene su u oglasu
Цена не указана|Price not listed|Cijena nije navedena
Скрыто оператором|Hidden by an operator|Sakrio operater
Рейтинг {0}, отзывов: {1}|Rating {0}, reviews: {1}|Ocjena {0}, recenzija: {1}
Без отзывов|No reviews|Bez recenzija
Убрать из сравнения|Remove from comparison|Ukloni iz poređenja
Сравнить|Compare|Uporedi
Выбрано|Selected|Odabrano
Статус заказа обновлён|Order status updated|Status narudžbe je ažuriran
Все заказы|All orders|Sve narudžbe
ЗАКАЗ #|ORDER #|NARUDŽBA #
Обновлён|Updated|Ažurirano
Путь вашей посылки|Delivery progress|Tok dostave
История заказа|Order history|Istorija narudžbe
Сохраняем…|Saving…|Čuvamo…
Арбитр разбирается|Under review by the arbitrator|Arbitar razmatra slučaj
Решение принято|Decision made|Odluka je donesena
Проблема с заказом|Problem with the order|Problem s narudžbom
Фото к претензии|Photo attached to the dispute|Fotografija uz prigovor
Полный возврат|Full refund|Puni povraćaj
Частичный возврат|Partial refund|Djelimični povraćaj
Жалоба отклонена|Claim dismissed|Prigovor je odbijen
Сумма возврата:|Refund amount:|Iznos povraćaja:
Возврат выполняется сторонами напрямую.|The parties arrange the refund directly.|Strane se direktno dogovaraju o povraćaju.
Диалог по заказу|Order conversation|Razgovor o narudžbi
Договорённости сохраняются здесь. При споре их увидит арбитр.|Agreements stay here. In a dispute the arbitrator can read them.|Dogovori ostaju ovdje. U slučaju spora arbitar ih može pregledati.
Сообщения по заказу|Order messages|Poruke o narudžbi
Поздоровайтесь и уточните детали.|Say hello and confirm the details.|Pozdravite se i dogovorite detalje.
Напишите сообщение…|Write a message…|Napišite poruku…
СОГЛАСОВАННАЯ СТОИМОСТЬ|AGREED PRICE|DOGOVORENA CIJENA
Наличными при личной встрече|Pay in cash when you meet|Gotovinom pri susretu
Ваши контакты|Contact details|Kontakti
Контакты видны только участникам заказа и арбитру.|Contact details are visible to the parties and the arbitrator.|Kontakti su vidljivi učesnicima narudžbe i arbitru.
Если что-то пошло не так, мы поможем разобраться.|We can help if something went wrong.|Možemo pomoći ako nešto pođe po zlu.
Спор открыт. Арбитр и исполнитель получили уведомления.|Dispute opened. The arbitrator and provider have been notified.|Spor je otvoren. Arbitar i izvršilac su obaviješteni.
Поможем разобраться|Get help with an order|Zatražite pomoć s narudžbom
Опишите, что произошло. Исполнитель и арбитр получат уведомление, а заказ перейдёт в статус «Открыт спор».|Describe what happened. The provider and arbitrator will be notified and the order will be marked as disputed.|Opišite šta se desilo. Izvršilac i arbitar biće obaviješteni, a narudžba označena kao sporna.
Что пошло не так|What went wrong?|Šta je pošlo po zlu?
Что ожидали получить, что получили, как хотели бы решить вопрос…|What you expected, what you received and how you’d like to resolve it…|Šta ste očekivali, šta ste dobili i kako biste riješili problem…
Фото, если есть|Photo, if available|Fotografija, ako je imate
JPG, PNG или WebP, до 5 МБ. Видно только участникам и арбитру.|JPG, PNG or WebP, up to 5 MB. Visible to the parties and arbitrator.|JPG, PNG ili WebP do 5 MB. Vidljivo učesnicima i arbitru.
Открыть спор|Open a dispute|Otvori spor
Решение зафиксировано, стороны уведомлены.|The decision was recorded and both parties notified.|Odluka je zabilježena, a strane su obaviještene.
Решение арбитра|Arbitrator’s decision|Odluka arbitra
Результат|Outcome|Ishod
Отклонить жалобу|Dismiss the claim|Odbij prigovor
Сумма возврата, €|Refund amount, €|Iznos povraćaja, €
Комментарий к решению|Decision notes|Obrazloženje odluke
На основании чего принято решение и что должны сделать стороны…|Explain the decision and what each party should do…|Objasnite odluku i šta svaka strana treba da uradi…
Ответственная сторона|Responsible party|Odgovorna strana
Рейтинг не меняется|Keep ratings unchanged|Ocjene ostaju iste
Исполнитель · рейтинг −0,2|Provider · rating −0.2|Izvršilac · ocjena −0,2
Заказчик · рейтинг −0,2|Customer · rating −0.2|Naručilac · ocjena −0,2
Решение закрывает спор. Перевод средств стороны выполняют самостоятельно.|This decision closes the dispute. The parties arrange payment themselves.|Odluka zatvara spor. Strane samostalno uplaćuju sredstva.
Зафиксировать решение|Record the decision|Zabilježi odluku
Войдите, чтобы видеть свои заявки, заказы и переписку.|Sign in to see your requests, orders and messages.|Prijavite se da vidite zahtjeve, narudžbe i poruke.
Главная|Home|Početna
Личное пространство|My workspace|Moj prostor
Обзор|Overview|Pregled
Профиль|Profile|Profil
Рейтинг|Rating|Ocjena
Услуга|Service|Usluga
Заказ от|Order from|Narudžba od
Сравнить {0} {1}|Compare {0} {1}|Uporedi {0} {1}
Рассмотреть спор|Review dispute|Razmotri spor
С чего продолжить|Pick up where you left off|Nastavite gdje ste stali
Ближайшие действия|Next actions|Sljedeći koraci
Список заказов|Order list|Lista narudžbi
Мои заявки|My requests|Moji zahtjevi
Предложения|Listings|Oglasi
Споры|Disputes|Sporovi
ВАШ ДЕНЬ СТАЛ ЧУТЬ ПРОЩЕ|YOUR WORKSPACE|VAŠ PROSTOR
Помогаем договориться|Resolve disputes|Rješavanje sporova
Здравствуйте,|Hello,|Zdravo,
История договорённостей и споры, которым нужно решение.|Order history and disputes needing a decision.|Istorija dogovora i sporovi koje treba riješiti.
Всё, о чём договорились. Всё, что ещё впереди.|Keep track of your requests, orders and conversations.|Pratite svoje zahtjeve, narudžbe i razgovore.
Добавить предложение|Add a listing|Dodaj oglas
Новая заявка|New request|Novi zahtjev
Разделы кабинета|Workspace sections|Odjeljci naloga
Профиль и контакты|Profile and contacts|Profil i kontakti
Имя, город, Viber и Telegram|Name, city, Viber and Telegram|Ime, grad, Viber i Telegram
Активные заказы|Active orders|Aktivne narudžbe
Статусы и переписка|Updates and messages|Statusi i poruke
Открытые заявки|Open requests|Otvoreni zahtjevi
Здесь приходят отклики|See replies here|Ovdje stižu ponude
Открытые споры|Open disputes|Otvoreni sporovi
Завершённые заказы|Completed orders|Završene narudžbe
Требуют вашего решения|Need your decision|Čekaju vašu odluku
Вся история сохранена|View order history|Pogledajte istoriju
ПОД РУКОЙ|AT A GLANCE|NA DOHVAT RUKE
Последние заказы|Recent orders|Nedavne narudžbe
Начнём с хорошего дела?|Start with a request|Počnite sa zahtjevom
Создайте заявку и выберите подходящий отклик. Здесь появится ваш первый заказ.|Post a request and accept a reply. Your first order will appear here.|Objavite zahtjev i prihvatite ponudu. Ovdje će se pojaviti prva narudžba.
Что-то важное издалека?|Ordering from abroad?|Naručujete iz inostranstva?
Найдите логиста для вашей покупки.|Find a delivery provider for your purchase.|Pronađite izvršioca za dostavu kupovine.
Найдите помощь с оформлением покупки.|Find someone to help place your order.|Pronađite pomoć pri naručivanju.
Хорошие люди рядом|Local marketplace|Lokalni katalog
Услуги и полезные находки в вашем городе.|Browse services and goods in your city.|Pregledajte usluge i proizvode u svom gradu.
Ваши задачи|Your requests|Vaši zahtjevi
Откройте заявку, чтобы сравнить отклики и выбрать исполнителя.|Open a request to compare replies and choose a provider.|Otvorite zahtjev da uporedite ponude i izaberete izvršioca.
Пока без забот|No requests yet|Još nema zahtjeva
Нужна помощь? Расскажите о задаче — исполнители предложат свои условия.|Need help? Post a request to receive offers.|Treba vam pomoć? Objavite zahtjev i dobićete ponude.
Мои объявления|My listings|Moji oglasi
Услуги и товары, которые люди могут найти в каталоге.|Services and goods people can find in the catalog.|Usluge i proizvodi dostupni u katalogu.
Покажите, чем можете помочь|Publish your first listing|Objavite prvi oglas
Помогаем найти решение|Resolve disputes|Rješavanje sporova
Переписка, история заказа и материалы сторон — внутри каждого спора.|Each dispute contains the conversation, order history and evidence.|Svaki spor sadrži razgovor, istoriju narudžbe i dokaze.
Нужно решение|Decision needed|Potrebna odluka
Всё спокойно|All caught up|Sve je pregledano
Открытых споров нет.|There are no open disputes.|Nema otvorenih sporova.
Активные|Active|Aktivno
Завершённые|Completed|Završeno
ДОГОВОРИЛИСЬ. СОХРАНИЛИ. СДЕЛАЛИ.|TRACK YOUR ORDERS|PRATITE NARUDŽBE
Мои|My|Moje
заказы.|orders.|narudžbe.
Услуги, доставки и все договорённости — перед глазами.|Track services, deliveries and agreements in one place.|Pratite usluge, dostave i dogovore na jednom mjestu.
Состояние заказов|Order status|Status narudžbi
Поиск по заказам|Search orders|Pretraži narudžbe
Название, человек или город|Title, person or city|Naslov, osoba ili grad
Очистить поиск заказов|Clear order search|Obriši pretragu narudžbi
Фильтры|Filters|Filteri
Тип заказа|Order type|Vrsta narudžbe
Все типы|All types|Sve vrste
Доставки|Deliveries|Dostave
Сортировка заказов|Sort orders|Sortiraj narudžbe
Сначала новые|Newest first|Najnovije prvo
Сначала дешевле|Lowest price first|Najniža cijena prvo
Сначала дороже|Highest price first|Najviša cijena prvo
заказ|order|narudžba
заказа|orders|narudžbe
заказов|orders|narudžbi
 · Доставки| · Deliveries| · Dostave
 · Услуги| · Services| · Usluge
Таких заказов пока нет|No matching orders|Nema odgovarajućih narudžbi
Попробуйте другое название, город или сочетание фильтров.|Try another title, city or combination of filters.|Pokušajte sa drugim naslovom, gradom ili filterima.
Показать все заказы|Show all orders|Prikaži sve narudžbe
Здесь начнутся хорошие дела|Your first order starts with a request|Prva narudžba počinje zahtjevom
Выберите отклик на свою заявку — заказ появится здесь вместе с перепиской и историей статусов.|Accept a reply to see the order, messages and updates here.|Prihvatite ponudu da ovdje vidite narudžbu, poruke i statuse.
Создать первую заявку|Post your first request|Objavi prvi zahtjev
Все условия, сообщения и изменения статуса сохраняются внутри заказа.|Terms, messages and status changes are saved in each order.|Uslovi, poruke i promjene statusa čuvaju se u narudžbi.
Условия согласованы|Terms agreed|Uslovi dogovoreni
В работе|In progress|U toku
В пути|In transit|Na putu
Готов к получению|Ready for pickup|Spremno za preuzimanje
Завершён|Completed|Završeno
Открыт спор|Dispute open|Spor je otvoren
Спор разрешён|Dispute resolved|Spor je riješen
Согласовано|Agreed|Dogovoreno
Прибыло|Arrived|Stiglo
Завершено|Completed|Završeno
Дальнейшие действия — в разделе спора. История заказа и договорённостей сохранена.|See the dispute for next steps. The order history and agreements are saved.|Pogledajte spor za sljedeće korake. Istorija i dogovori su sačuvani.
Решение и договорённости сторон сохранены в истории заказа.|The decision and agreements are saved in the order history.|Odluka i dogovori sačuvani su u istoriji narudžbe.
{0}: {1}. Этап {2} из {3}.|{0}: {1}. Step {2} of {3}.|{0}: {1}. Korak {2} od {3}.
Этапы заказа|Order stages|Faze narudžbe
Получено|Received|Primljeno
 — пройден| — complete| — završeno
 — текущий этап| — current| — trenutna faza
 — впереди| — pending| — predstoji
Укажите, как к вам обращаться и как с вами связаться.|Tell people how to address you and how to get in touch.|Navedite kako da vam se obraćamo i kako da vas kontaktiramo.
Аккаунт|Account|Nalog
Почта для входа|Sign-in email|Email za prijavu
Язык на этом устройстве|Language on this device|Jezik na ovom uređaju
Профиль сохранён|Profile saved|Profil je sačuvan
Личные данные|Personal details|Lični podaci
Имя|Name|Ime
Город профиля|Profile city|Grad u profilu
О себе|About you|O vama
Расскажите, чем вы можете помочь|Describe how you can help|Opišite kako možete pomoći
Добавьте короткое описание|Add a short description|Dodajte kratak opis
Описание видно в ваших объявлениях.|Your description appears on your listings.|Opis se prikazuje u vašim oglasima.
Описание видно в вашем кабинете.|Your description is visible in your account.|Opis je vidljiv na vašem nalogu.
Контакты|Contacts|Kontakti
Показывать Viber и Telegram в объявлениях|Show Viber and Telegram on listings|Prikaži Viber i Telegram u oglasima
Посетители увидят их в объявлениях, где вы не указали отдельные контакты.|These contacts appear on listings without their own contact details.|Kontakti se prikazuju u oglasima u kojima nijeste naveli posebne kontakte.
Контакт для заказов|Contact for orders|Kontakt za narudžbe
Номер телефона или имя в мессенджере|Phone number or messaging username|Broj telefona ili korisničko ime
Виден участникам заказа и арбитру после согласования.|Visible to the parties and arbitrator after an order is agreed.|Vidljivo učesnicima i arbitru nakon dogovora.
Отменить|Cancel|Otkaži
Сохранить профиль|Save profile|Sačuvaj profil
Предложения для сравнения|Listings to compare|Oglasi za poređenje
Ваш короткий список|Your shortlist|Vaš uži izbor
из 3 предложений|of 3 listings|od 3 oglasa
Убрать из сравнения: {0}|Remove from comparison: {0}|Ukloni iz poređenja: {0}
Очистить сравнение|Clear comparison|Obriši poređenje
Выбирайте с уверенностью|Compare listings|Uporedite oglase
Сравните условия и откройте предложение, которое подходит вашей задаче. Цены «от» указаны за разные единицы — учитывайте их при выборе.|Compare the terms and open a listing that fits your needs. Check what each starting price includes.|Uporedite uslove i otvorite oglas koji vam odgovara. Provjerite šta obuhvata svaka početna cijena.
Предложения больше недоступны|These listings are unavailable|Ovi oglasi više nijesu dostupni
Выберите другие варианты из каталога.|Choose other listings from the catalog.|Izaberite druge oglase iz kataloga.
Сравнение выбранных предложений|Compare selected listings|Uporedi odabrane oglase
Что важно|Details|Detalji
Автор в Telegram|Telegram author|Autor na Telegramu
Профиль отмечен|Verified profile|Potvrđen profil
Оценка|Rating|Ocjena
Нет оценок на blizu|No ratings on Blizu|Nema ocjena na Blizu
Следующий шаг|Next step|Sljedeći korak
Подробнее|View details|Detaljnije
Пожаловаться на предложение|Report listing|Prijavi oglas
Пожаловаться на исполнителя|Report provider|Prijavi izvršioca
Обращение отправлено. Ответ придёт в уведомления сервиса.|Report sent. You’ll receive a notification when it’s reviewed.|Prijava je poslata. Dobićete obavještenje nakon pregleda.
Сообщить о проблеме|Report a problem|Prijavi problem
Обращение увидит команда сервиса. Если проблема касается уже оформленного заказа, откройте спор внутри него — так арбитру будет доступна история.|The Blizu team will review your report. For an existing order, open a dispute from the order so the arbitrator can see its history.|Tim Blizu će pregledati prijavu. Za postojeću narudžbu otvorite spor u narudžbi da bi arbitar vidio njenu istoriju.
Причина обращения|Reason for report|Razlog prijave
Что произошло?|What happened?|Šta se desilo?
Не менее 10 символов. Опишите факты, которые помогут разобраться.|At least 10 characters. Include facts that will help us review the report.|Najmanje 10 znakova. Navedite činjenice koje će pomoći pri pregledu prijave.
Отправить обращение|Send report|Pošalji prijavu
Важное —|What matters is|Ono što je važno je
ближе, чем кажется.|closer than you think.|bliže nego što mislite.
Любимая вещь из России, Китая или Европы. Найдите логиста, сравните условия и договоритесь о доставке в Черногорию.|Find a provider to deliver your purchase from Russia, China or Europe to Montenegro.|Pronađite izvršioca za dostavu kupovine iz Rusije, Kine ili Evrope u Crnu Goru.
Заявка на доставку|Delivery request|Zahtjev za dostavu
Что хотите доставить?|What would you like delivered?|Šta želite da dostavite?
Ссылка на покупку|Purchase link|Link do kupovine
Вставьте ссылку на товар|Paste a product link|Zalijepite link do proizvoda
Откуда|From|Odakle
Страна отправления|Country of origin|Zemlja polaska
Россия|Russia|Rusija
Китай|China|Kina
Европа|Europe|Evropa
Другая страна|Another country|Druga zemlja
Получить предложения|Get offers|Primi ponude
Сначала условия и цена. Затем — ваше решение.|Review the price and terms before deciding.|Pregledajte cijenu i uslove prije odluke.
Объявления о закупках на Temu|Temu shopping listings|Oglasi za kupovinu na Temu
Добавьте ссылку на товар, начинающуюся с https:// или http://.|Enter a product link starting with https:// or http://.|Unesite link do proizvoda koji počinje sa https:// ili http://.
Расскажите о покупке|Describe your purchase|Opišite kupovinu
Ссылка на товар, страна отправления и город получения.|Product link, country of origin and destination city.|Link do proizvoda, zemlja polaska i grad preuzimanja.
Сравните предложения|Compare offers|Uporedite ponude
Логисты предложат цену и срок. Вы выбираете подходящие условия.|Providers suggest a price and timeframe. Choose the terms that suit you.|Izvršioci predlažu cijenu i rok. Izaberite uslove koji vam odgovaraju.
Следите за доставкой|Track delivery|Pratite dostavu
Переписка и история статусов сохранятся в одном заказе.|Messages and updates are saved in the order.|Poruke i statusi čuvaju se u narudžbi.
Подтвердите получение|Confirm receipt|Potvrdite prijem
Проверьте покупку и завершите заказ. Оплата — напрямую логисту.|Check your purchase and complete the order. Pay the provider directly.|Provjerite kupovinu i završite narudžbu. Platite direktno izvršiocu.
Как узнать стоимость?|How do I get a price?|Kako da saznam cijenu?
Создайте заявку со ссылкой на товар. Логисты пришлют свои предложения с ценой и сроками. До выбора отклика заказ не создаётся.|Post a request with a product link. Providers send prices and timeframes. An order is created when you accept an offer.|Objavite zahtjev sa linkom. Izvršioci šalju cijene i rokove. Narudžba nastaje kada prihvatite ponudu.
Можно ли обсудить детали с логистом?|Can I discuss the details with the provider?|Mogu li razgovarati o detaljima s izvršiocem?
В отклике логист описывает условия. После выбора предложения в заказе доступны контакты исполнителя и общая переписка.|The provider includes terms with their offer. After accepting, find contacts and messages in the order.|Izvršilac navodi uslove u ponudi. Nakon prihvatanja, kontakti i poruke su u narudžbi.
Как проходит оплата?|How do I pay?|Kako se plaća?
Вы рассчитываетесь напрямую с логистом. Заранее согласуйте способ и порядок оплаты: сервис не принимает и не хранит деньги.|Pay the provider directly. Agree on payment ahead of time. Blizu does not hold funds.|Plaćate direktno izvršiocu. Unaprijed dogovorite plaćanje. Blizu ne čuva novac.
Что делать, если возникла проблема?|What if something goes wrong?|Šta ako dođe do problema?
Откройте спор из заказа, опишите ситуацию и приложите фотографии. Арбитру будет доступна история заказа и переписки.|Open a dispute from the order, explain the issue and attach photos. The arbitrator can review the order history and messages.|Otvorite spor iz narudžbe, opišite problem i priložite fotografije. Arbitar može pregledati istoriju i poruke.
ИЗ ДРУГИХ СТРАН — К ВАМ ДОМОЙ|FROM ABROAD TO YOUR HOME|IZ INOSTRANSTVA DO VAS
Доставка из России, Китая и Европы в Черногорию|Delivery from Russia, China and Europe to Montenegro|Dostava iz Rusije, Kine i Evrope u Crnu Goru
ДАЛЬШЕ — ТОЛЬКО ПУТЬ|ON THE WAY|NA PUTU
ТОЧКА НАЗНАЧЕНИЯ|DESTINATION|ODREDIŠTE
Черногория|Montenegro|Crna Gora
От покупки до получения — в одном заказе|From purchase to pickup in one order|Od kupovine do preuzimanja u jednoj narudžbi
БЕЗ ЛИШНИХ СЛОЖНОСТЕЙ|DELIVERY MADE SIMPLE|JEDNOSTAVNA DOSTAVA
Четыре простых шага|Four easy steps|Četiri laka koraka
Мои доставки|My deliveries|Moje dostave
ПОЛЕЗНО ЗНАТЬ ЗАРАНЕЕ|BEFORE YOU START|PRIJE NEGO ŠTO POČNETE
Всё начинается|Know what to|Saznajte šta da
с ясности.|expect.|očekujete.
Чтобы вы чувствовали себя спокойно на каждом этапе.|Answers to common delivery questions.|Odgovori na česta pitanja o dostavi.
Обращения|Reports|Prijave
Пользователи|Users|Korisnici
Журнал действий|Audit log|Dnevnik aktivnosti
Все пользователи|All users|Svi korisnici
Заблокированные|Blocked|Blokirani
Все предложения|All listings|Svi oglasi
В каталоге|In the catalog|U katalogu
Скрытые оператором|Hidden by an operator|Sakriveni od operatera
Автор заблокирован|Author blocked|Autor je blokiran
Ждут рассмотрения|Awaiting review|Čekaju pregled
Все обращения|All reports|Sve prijave
Рассмотренные|Reviewed|Pregledane
Отклонённые|Dismissed|Odbijene
Все действия|All actions|Sve aktivnosti
Блокировать|Block|Blokiraj
Снять блокировку|Unblock|Odblokiraj
Добавить отметку|Mark as verified|Označi kao potvrđeno
Снять отметку|Remove verification|Ukloni potvrdu
Скрыть предложение|Hide listing|Sakrij oglas
Снять скрытие|Restore visibility|Vrati vidljivost
Действующие сессии будут завершены. Предложения и открытые заявки участника исчезнут из публичной выдачи. История заказов сохранится.|Active sessions will end. Listings and open requests will be hidden. Order history stays available.|Aktivne sesije biće zatvorene. Oglasi i otvoreni zahtjevi biće sakriveni. Istorija ostaje dostupna.
Участник снова сможет войти. Предложения, отдельно скрытые оператором, останутся скрытыми.|The member can sign in again. Individually hidden listings stay hidden.|Član će se ponovo moći prijaviti. Posebno sakriveni oglasi ostaju sakriveni.
У профиля появится отметка, установленная командой сервиса. Укажите основание вашего решения.|A verification mark will appear on the profile. Enter your reason.|Na profilu će se prikazati potvrda. Navedite razlog.
Отметка будет снята с профиля и предложений исполнителя.|The verification mark will be removed from the profile and listings.|Potvrda će biti uklonjena s profila i oglasa.
Предложение исчезнет из каталога, избранного и публичного просмотра. Автор увидит причину в кабинете. Действующие заказы сохранятся.|The listing will disappear from public pages and favorites. The author can see the reason. Existing orders stay available.|Oglas nestaje iz javnog prikaza i omiljenih. Autor vidi razlog. Postojeće narudžbe ostaju.
Отдельное скрытие будет снято. Если автор заблокирован, предложение останется недоступным в каталоге.|Restore visibility for this listing. Listings by blocked authors remain unavailable.|Vratite vidljivost oglasu. Oglasi blokiranih autora ostaju nedostupni.
Ждёт рассмотрения|Awaiting review|Čeka pregled
Рассмотрено|Reviewed|Pregledano
Отклонено|Dismissed|Odbijeno
Без изменения состояния|Keep current state|Zadrži trenutno stanje
Заблокировать аккаунт|Block account|Blokiraj nalog
да|yes|da
нет|no|ne
Блокировка|Block|Blokada
Отметка|Verification mark|Oznaka potvrde
Скрытие|Hidden status|Sakriveni status
Доступ оператора|Operator access|Pristup operatera
Состояние|Status|Status
Действие|Action|Radnja
Пространство команды|Team workspace|Prostor tima
Войдите в учётную запись с разрешением оператора.|Sign in to an account with operator access.|Prijavite se na nalog s pristupom operatera.
Доступ ограничен|Access restricted|Pristup je ograničen
Панель доступна сотрудникам, которым выдано разрешение оператора.|The dashboard is available to staff with operator access.|Panel je dostupan članovima tima s pristupom operatera.
КОМАНДА BLIZU|BLIZU TEAM|TIM BLIZU
Всё под|Moderation|Moderacija
вниманием.|dashboard.|na jednom mjestu.
Панель оператора · пользователи, предложения и обращения.|Operator dashboard for users, listings and reports.|Panel operatera za korisnike, oglase i prijave.
Действия сохраняются в журнале|Actions are recorded in the audit log|Radnje se bilježe u dnevniku
Сводка сервиса|Marketplace overview|Pregled platforme
Ждут ответа|Awaiting a response|Čekaju odgovor
Обращения пользователей|User reports|Prijave korisnika
Заблокировано: {0}|Blocked: {0}|Blokirano: {0}
Загружаем сводку|Loading overview|Učitavamo pregled
Доступные предложения|Available listings|Dostupni oglasi
Скрыто|Hidden|Sakriveno
Решения модерации|Moderation decisions|Odluke moderacije
Не удалось обновить сводку:|Couldn’t update the overview:|Pregled se ne može ažurirati:
Разделы панели|Dashboard sections|Odjeljci panela
Поиск в панели|Search dashboard|Pretraži panel
Имя, email или город|Name, email or city|Ime, email ili grad
Участник, действие или причина|Member, action or reason|Član, radnja ili razlog
Название, участник или текст|Title, member or text|Naslov, član ili tekst
Фильтр панели|Dashboard filter|Filter panela
Обновляем данные…|Refreshing data…|Ažuriramo podatke…
Записей: {0}|Entries: {0}|Zapisa: {0}
По этим условиям ничего нет|No matching results|Nema odgovarajućih rezultata
Пока всё спокойно|All caught up|Sve je pregledano
Здесь пока нет записей|No entries yet|Još nema zapisa
Новые обращения пользователей появятся в этой очереди.|New user reports will appear here.|Nove prijave korisnika pojaviće se ovdje.
Причина и результат каждого действия появятся в журнале.|The reason and result of each action will appear in the audit log.|Razlog i ishod svake radnje pojaviće se u dnevniku.
Измените фильтр или поисковый запрос.|Change the filter or search query.|Promijenite filter ili pretragu.
Пользователи сервиса|Marketplace users|Korisnici platforme
Пользователь|User|Korisnik
Активность|Activity|Aktivnost
Действия|Actions|Radnje
Заблокирован|Blocked|Blokiran
Активен|Active|Aktivan
С отметкой|Verified|Potvrđen
Предложений:|Listings:|Oglasa:
Заказов:|Orders:|Narudžbi:
Доступ управляется на сервере|Access is managed on the server|Pristup se uređuje na serveru
Предложения сервиса|Marketplace listings|Oglasi platforme
Автор|Author|Autor
Видимость|Visibility|Vidljivost
Недоступно в каталоге|Unavailable in the catalog|Nedostupno u katalogu
Просмотреть|View|Pogledaj
Скрыть|Hide|Sakrij
Обращение|Report|Prijava
Отправитель|Submitted by|Podnosilac
Рассмотреть|Review|Pregledaj
Посмотреть решение|View decision|Pogledaj odluku
Журнал действий оператора|Operator audit log|Dnevnik radnji operatera
Участник|Member|Član
Причина|Reason|Razlog
Изменение|Change|Promjena
После|After|Poslije
Страницы панели|Dashboard pages|Stranice panela
Блокировки и скрытие обратимы. Коммерческие споры рассматриваются арбитром в заказе.|Blocks and visibility changes are reversible. Order disputes are handled by the arbitrator.|Blokiranje i skrivanje mogu se poništiti. Sporove oko narudžbi rješava arbitar.
Решение сохранено в журнале|Decision recorded in the audit log|Odluka je zabilježena u dnevniku
Причина решения|Reason for the decision|Razlog odluke
В журнале сохранятся автор, причина и изменение состояния.|The audit log records the author, reason and change.|U dnevniku se bilježe autor, razlog i promjena stanja.
Отмена|Cancel|Otkaži
Рассмотрение обращения|Review report|Pregled prijave
Просмотреть объект обращения|View reported item|Pogledaj prijavljeni sadržaj
Решение|Decision|Odluka
Действие над объектом|Moderation action|Mjera moderacije
Оставить текущее состояние|Keep current state|Zadrži trenutno stanje
Решение и основание|Decision and rationale|Odluka i obrazloženje
Этот текст получит отправитель обращения.|The person who submitted the report will receive this text.|Ovaj tekst dobiće podnosilac prijave.
Сохранить решение|Save decision|Sačuvaj odluku
Диалог не найден.|Conversation not found.|Razgovor nije pronađen.
Участник диалога недоступен.|This participant is unavailable.|Učesnik razgovora nije dostupan.
Предложение не найдено.|Listing not found.|Oglas nije pronađen.
Профиль не найден.|Profile not found.|Profil nije pronađen.
Это ваше объявление.|This is your own listing.|Ovo je vaš oglas.
Войдите в аккаунт, чтобы продолжить.|Sign in to continue.|Prijavite se da nastavite.
Недостаточно прав для этого действия.|You don’t have access to this action.|Nemate dozvolu za ovu radnju.
Неверный email или пароль.|Incorrect email or password.|Pogrešan email ili lozinka.
Этот email уже зарегистрирован.|That email is already registered.|Taj email je već registrovan.
Укажите имя пользователя Telegram, например @username.|Enter a Telegram username such as @username.|Unesite korisničko ime za Telegram, na primjer @username.
Укажите номер Viber с кодом страны, например +382…|Enter a Viber number with its country code, such as +382…|Unesite Viber broj s pozivnim brojem države, na primjer +382…
Сервис временно недоступен. Попробуйте ещё раз чуть позже.|The service is temporarily unavailable. Try again shortly.|Servis je privremeno nedostupan. Pokušajte ponovo kasnije.
Нет соединения с сервером. Проверьте подключение и попробуйте снова.|Couldn’t connect. Check your connection and try again.|Veza nije uspostavljena. Provjerite konekciju i pokušajte ponovo.
Не удалось выполнить запрос.|The request failed.|Zahtjev nije uspio.
Закрыть уведомление|Dismiss notification|Zatvori obavještenje
Принять в работу|Accept order|Prihvati narudžbu
Посылка отправлена|Mark as shipped|Označi kao poslato
Прибыло в пункт выдачи|Mark ready for pickup|Označi kao spremno za preuzimanje
Подтвердить получение|Confirm receipt|Potvrdi prijem
Начать работу|Start work|Započni rad
Подтвердить выполнение|Confirm completion|Potvrdi završetak
Спам или реклама|Spam or advertising|Neželjeni sadržaj ili reklama
Подозрение на обман|Suspected fraud|Sumnja na prevaru
Неподходящий контент|Inappropriate content|Neprimjeren sadržaj
Другая причина|Other reason|Drugi razlog
Аккаунт заблокирован|Account blocked|Nalog je blokiran
Аккаунт разблокирован|Account unblocked|Nalog je odblokiran
Отметка профиля добавлена|Verification mark added|Potvrda profila je dodata
Отметка профиля снята|Verification mark removed|Potvrda profila je uklonjena
Предложение скрыто|Listing hidden|Oglas je sakriven
Скрытие предложения снято|Listing visibility restored|Vidljivost oglasa je vraćena
Жалоба рассмотрена|Report reviewed|Prijava je pregledana
Создан доступ оператора|Operator access created|Pristup operatera je kreiran
Выдан доступ оператора|Operator access granted|Pristup operatera je odobren
Отозван доступ оператора|Operator access revoked|Pristup operatera je ukinut
Редактировать|Edit|Uredi
Редактировать объявление|Edit listing|Uredi oglas
Редактирование объявления|Listing edited|Oglas je izmijenjen
Объявление обновлено|Listing updated|Oglas je ažuriran
Описание|Description|Opis
Цена в евро|Price in euros|Cijena u eurima
Единица цены|Pricing unit|Jedinica cijene
JPEG, PNG или WebP|JPEG, PNG or WebP|JPEG, PNG ili WebP
Фото {0}|Photo {0}|Fotografija {0}
Обложка|Cover|Naslovna
Добавить фото|Add photos|Dodaj fotografije
Заменить фото|Replace photo|Zamijeni fotografiju
Заменить фото {0}|Replace photo {0}|Zamijeni fotografiju {0}
Удалить фото|Remove photo|Ukloni fotografiju
Удалить фото {0}|Remove photo {0}|Ukloni fotografiju {0}
Сделать обложкой|Use as cover|Postavi kao naslovnu
Сделать фото {0} обложкой|Use photo {0} as cover|Postavi fotografiju {0} kao naslovnu
Можно добавить не больше {0} фотографий.|You can add up to {0} photos.|Možete dodati do {0} fotografija.
Сохранить изменения|Save changes|Sačuvaj izmjene
Сохраняем…|Saving…|Čuvanje…
Загрузите фотографии в формате JPEG, PNG или WebP.|Use JPEG, PNG or WebP photos.|Koristite fotografije u formatu JPEG, PNG ili WebP.
Не удалось обработать фотографию. Выберите другой файл.|Couldn’t process this photo. Choose another file.|Fotografija nije obrađena. Izaberite drugu datoteku.
Порог загрузки — 5 МБ. Выберите файлы меньшего размера.|The upload limit is 5 MB. Choose smaller files.|Ograničenje otpremanja je 5 MB. Izaberite manje datoteke.
Общий размер новых фотографий превышает 5 МБ.|New photos exceed the 5 MB upload limit.|Nove fotografije prelaze ograničenje od 5 MB.
Редактировать объявление может автор или администратор.|The listing author or an administrator can edit it.|Oglas može urediti autor ili administrator.
Объявление уже изменилось. Откройте форму редактирования снова.|The listing has changed. Reopen the editor.|Oglas je u međuvremenu izmijenjen. Ponovo otvorite obrazac za uređivanje.
Укажите цену объявления.|Enter the listing price.|Unesite cijenu oglasa.
Новое сообщение:|New message:|Nova poruka:
Новая заявка:|New request:|Novi zahtjev:
Вас выбрали исполнителем:|You were selected as the provider:|Izabrani ste za izvršioca:
Выбран срок:|Time selected:|Termin je izabran:
Ваш заказ обновлён:|Order updated:|Narudžba je ažurirana:
услуга|service|usluga
час|hour|sat
порция|portion|porcija
товар|item|proizvod
кг|kg|kg
консультация|consultation|konsultacija
карусель|carousel|karusel
Пейзажи Черногории|Landscapes of Montenegro|Predjeli Crne Gore
Котор|Kotor|Kotor
Свети-Стефан|Sveti Stefan|Sveti Stefan
Пераст|Perast|Perast
Дурмитор|Durmitor|Durmitor
Терракотовые крыши Котора на берегу Бока-Которского залива|Terracotta rooftops of Kotor on the Bay of Kotor|Terakotni krovovi Kotora uz Bokokotorski zaliv
Остров Свети-Стефан и бирюзовое Адриатическое море|Sveti Stefan island and the turquoise Adriatic Sea|Ostrvo Sveti Stefan i tirkizno Jadransko more
Каменные дома и колокольня Пераста у подножия гор|Stone houses and the bell tower of Perast beneath the mountains|Kamene kuće i zvonik Perasta podno planina
Отражение гор и леса в зелёной воде Чёрного озера в Дурмиторе|Mountains and forest reflected in the green waters of Black Lake in Durmitor|Odraz planina i šume u zelenoj vodi Crnog jezera na Durmitoru
Черногория|Montenegro|Crna Gora
Маленькая страна.|A small country.|Mala zemlja.
Большое чувство дома.|A big feeling of home.|Veliki osjećaj doma.
Свои люди — рядом|Your people, nearby|Vaši ljudi su blizu
От первой заявки до результата|From first request to result|Od prvog zahtjeva do rezultata
Выбор фотографии|Choose a photo|Izaberite fotografiju
Показать фото: {0}|Show photo: {0}|Prikaži fotografiju: {0}
Управление каруселью|Carousel controls|Kontrole karusela
Приостановить слайд-шоу|Pause slideshow|Pauziraj projekciju
Включить слайд-шоу|Play slideshow|Pokreni projekciju
Предыдущее фото|Previous photo|Prethodna fotografija
Следующее фото|Next photo|Sljedeća fotografija
Фото {0} из {1}.|Photo {0} of {1}.|Fotografija {0} od {1}.
Этот email уже зарегистрирован. Войдите по паролю или по коду из письма, затем привяжите Google в профиле.|This email is already registered. Sign in with your password or an email code, then link Google in your profile.|Ova email adresa je već registrovana. Prijavite se lozinkom ili kodom iz emaila, a zatim povežite Google u profilu.
Забыли пароль?|Forgot password?|Zaboravili ste lozinku?
Изменить пароль|Change password|Promijenite lozinku
Новый пароль|New password|Nova lozinka
Сохранить новый пароль|Save new password|Sačuvaj novu lozinku
Сохраняем…|Saving…|Čuvanje…
Пароль обновлён.|Password updated.|Lozinka je ažurirana.
Войти через приложение Telegram|Sign in with the Telegram app|Prijavite se putem aplikacije Telegram
В боте нажмите «Начать», затем «Войти в Blizu». Если сайт откроется в другом браузере, а вы хотите войти здесь, введите код от бота.|In the bot, press Start, then “Войти в Blizu”. If the site opens in another browser and you want to sign in here, enter the code from the bot.|U botu pritisnite Start, zatim „Войти в Blizu“. Ako se sajt otvori u drugom pregledaču, a želite da se prijavite ovdje, unesite kod koji je poslao bot.
Войти по коду|Sign in with the code|Prijavite se kodom
Проверяем…|Checking…|Provjera…
Код от бота|Code from the bot|Kod od bota
Нет Telegram на этом телефоне?|No Telegram on this phone?|Nemate Telegram na ovom telefonu?
Нет приложения Telegram?|No Telegram app?|Nemate aplikaciju Telegram?
Войдите по номеру телефона.|Sign in with your phone number.|Prijavite se brojem telefona.
Бот присылает новые сообщения в Telegram. Там же можно ответить.|The bot sends new messages to Telegram. You can reply there too.|Bot šalje nove poruke na Telegram. Tamo možete i odgovoriti.
Откройте бота и нажмите «Начать», чтобы получать сообщения в Telegram.|Open the bot and press Start to get messages in Telegram.|Otvorite bota i pritisnite Start da biste primali poruke na Telegramu.
QR-код для телефона|QR code for your phone|QR kod za telefon
Скрыть QR-код|Hide QR code|Sakrij QR kod
QR-код для входа в бота|QR code that opens the bot|QR kod koji otvara bota
Наведите камеру телефона, и откроется бот Blizu.|Point your phone camera here to open the Blizu bot.|Usmjerite kameru telefona ovdje da otvorite Blizu bota.
Кода не будет. Откройте Telegram и подтвердите вход.|There will be no code. Open Telegram and confirm the sign-in.|Kod neće stići. Otvorite Telegram i potvrdite prijavu.
Вход через Telegram|Telegram sign-in|Prijava putem Telegrama
Вы входите в Blizu как {0}.|You are signing in to Blizu as {0}.|Prijavljujete se na Blizu kao {0}.
Вы входите в Blizu через Telegram.|You are signing in to Blizu with Telegram.|Prijavljujete se na Blizu putem Telegrama.
Если это не ваше имя, закройте страницу.|If this is not your name, close the page.|Ako ovo nije vaše ime, zatvorite stranicu.
Ссылка для входа устарела или уже использована. Начните вход заново.|The sign-in link has expired or was already used. Start again.|Link za prijavu je istekao ili je već iskorišćen. Počnite ponovo.
Код не подошёл или устарел. Проверьте код или начните вход заново.|The code is wrong or has expired. Check the code or start again.|Kod nije ispravan ili je istekao. Provjerite kod ili počnite ponovo.
Этот Telegram уже привязан к другому аккаунту.|This Telegram is already linked to another account.|Ovaj Telegram je već povezan s drugim nalogom.
К аккаунту уже привязан другой Telegram.|Another Telegram is already linked to this account.|S ovim nalogom je već povezan drugi Telegram.
Привязать Telegram|Link Telegram|Povežite Telegram
В боте нажмите «Начать», затем «Привязать Telegram». Если сайт откроется в другом браузере, введите здесь код от бота.|In the bot, press Start, then “Привязать Telegram”. If the site opens in another browser, enter the code from the bot here.|U botu pritisnite Start, zatim „Привязать Telegram“. Ako se sajt otvori u drugom pregledaču, ovdje unesite kod koji je poslao bot.
Привязать по коду|Link with the code|Povežite kodom
Подтвердите по номеру телефона.|Confirm with your phone number.|Potvrdite brojem telefona.
Привязка Telegram|Linking Telegram|Povezivanje Telegrama
Вы привязываете Telegram к своему аккаунту Blizu: {0}.|You are linking Telegram to your Blizu account: {0}.|Povezujete Telegram sa svojim Blizu nalogom: {0}.
Чтобы привязать Telegram, откройте ссылку в браузере, где вы вошли в свой аккаунт Blizu, или введите там код от бота.|To link Telegram, open the link in the browser where you are signed in to your Blizu account, or enter the code from the bot there.|Da povežete Telegram, otvorite link u pregledaču u kojem ste prijavljeni na svoj Blizu nalog ili tamo unesite kod od bota.
Вход через Telegram включён|Telegram sign-in is on|Prijava putem Telegrama je uključena
Сообщения в Telegram|Messages in Telegram|Poruke na Telegramu
Проверяем подключение…|Checking connection…|Provjera povezivanja…
Не удалось проверить подключение Telegram.|Could not check the Telegram connection.|Nije moguće provjeriti Telegram vezu.
Подключено: сообщения приходят от бота|Connected: messages come from the bot|Povezano: poruke stižu od bota
Не подключено: бот не присылает вам сообщения. Откройте бота и нажмите «Начать», чтобы получать сообщения Blizu в Telegram.|Not connected: the bot does not send you messages. Open the bot and press Start to get Blizu messages in Telegram.|Nije povezano: bot vam ne šalje poruke. Otvorite bota i pritisnite Start da biste primali Blizu poruke na Telegramu.
Открыть бота|Open the bot|Otvori bota
Подключить Telegram|Connect Telegram|Poveži Telegram
Отключить сообщения|Turn off messages|Isključi poruke
Отключаем…|Disconnecting…|Prekidanje veze…
Создаём ссылку…|Creating link…|Kreiranje veze…
Telegram отключён от переписок Blizu.|Telegram disconnected from Blizu chats.|Telegram je isključen iz Blizu razgovora.
Не пропускайте сообщения покупателей|Don't miss messages from buyers|Ne propuštajte poruke kupaca
Подключите Telegram, и бот пришлёт сообщение, как только вам напишут по объявлению.|Connect Telegram and the bot will message you as soon as someone writes about your listing.|Povežite Telegram i bot će vam poslati poruku čim vam neko piše o oglasu.
Наличие, цену и детали уточните у автора в личных сообщениях.|Ask the author about availability, the price and details in private messages.|Dostupnost, cijenu i detalje provjerite kod autora u privatnim porukama.
По какому объявлению|Which listing is this about|Na koji oglas se odnosi
Написать|Message|Piši
Логи|Logs|Logovi
Все записи|All records|Svi zapisi
Поиск по логам|Log search|Pretraga logova
Пользователь или id|User or id|Korisnik ili id
С какого времени|From|Od
По какое время|To|Do
Всё: {0}|All: {0}|Sve: {0}
Любой результат|Any result|Bilo koji rezultat
Цепочка {0}|Chain {0}|Lanac {0}
Время|Time|Vrijeme
Из бота|From the bot|Iz bota
С сайта|From the site|Sa sajta
Telegram подключён|Telegram connected|Telegram povezan
Telegram не подключён|Telegram not connected|Telegram nije povezan
Код ответа: {0}|Response code: {0}|Kod odgovora: {0}
{0} мс|{0} ms|{0} ms
Открытых вкладок: {0}|Open tabs: {0}|Otvorenih kartica: {0}
Пропущено: {0}|Skipped: {0}|Preskočeno: {0}
Отправлено с опозданием, с: {0}|Sent late, s: {0}|Poslato sa zakašnjenjem, s: {0}
Переписка: {0}|Conversation: {0}|Prepiska: {0}
Сообщение: {0}|Message: {0}|Poruka: {0}
Сообщение из переписки|Conversation message|Poruka iz prepiske
Ответ бота|Bot reply|Odgovor bota
Кнопка и код для входа|Sign-in button and code|Dugme i kod za prijavu
Приветствие бота|Bot greeting|Pozdrav bota
Код для входа|Sign-in code|Kod za prijavu
Начато|Started|Započeto
Успешно|Success|Uspješno
Не отправлено|Not sent|Nije poslato
Ошибка|Error|Greška
Неизвестно|Unknown|Nepoznato
Бот|Bot|Bot
Вход|Sign-in|Prijava
Письма|Emails|Emailovi
Открытый сайт|Open site|Otvoren sajt
Браузер|Browser|Pregledač
Запросы|Requests|Zahtjevi
Сервер|Server|Server
Сообщение получено сервером|Message received by the server|Server je primio poruku
Сообщение сохранено в переписку|Message saved to the conversation|Poruka sačuvana u prepisci
Определён получатель|Recipient determined|Primalac određen
Запрос в Telegram|Request to Telegram|Zahtjev Telegramu
Ответ Telegram|Telegram response|Odgovor Telegrama
В Telegram не отправлено|Not sent to Telegram|Nije poslato u Telegram
Команда боту|Bot command|Komanda botu
Подключение Telegram|Telegram connection|Povezivanje Telegrama
Отключение Telegram|Telegram disconnection|Isključivanje Telegrama
Вход на сайт|Site sign-in|Prijava na sajt
Запрос на отправку письма|Email request|Zahtjev za slanje emaila
Ответ почтового сервиса|Email service response|Odgovor email servisa
Письмо не отправлено|Email not sent|Email nije poslat
Запрос на отправку push|Push request|Zahtjev za slanje push obavještenja
Ответ push-сервиса|Push service response|Odgovor push servisa
Push не отправлен|Push not sent|Push nije poslat
Обновление открытого сайта|Open site refresh|Osvježavanje otvorenog sajta
Ошибка в браузере|Browser error|Greška u pregledaču
Запрос к серверу|Server request|Zahtjev serveru
Ошибка сервера|Server error|Greška servera
Запуск сервера|Server start|Pokretanje servera
Остановка сервера|Server stop|Zaustavljanje servera
Часть записей пропущена|Some records were skipped|Dio zapisa je preskočen
Имя, email или любой id|Name, email or any id|Ime, email ili bilo koji id
Когда|When|Kada
Последний час|Last hour|Posljednji sat
Последние сутки|Last 24 hours|Posljednja 24 sata
Последние 7 дней|Last 7 days|Posljednjih 7 dana
Всё время|All time|Sve vrijeme
Свой период|Custom period|Prilagođeni period
Что искать|What to find|Šta tražiti
Всё подряд|Everything|Sve
Есть проблема|Has a problem|Ima problem
Событий: {0}|Events: {0}|Događaja: {0}
Показать все события|Show all events|Prikaži sve događaje
Ссылка на цепочку {0}|Link to chain {0}|Link ka lancu {0}
Попробуйте «Всё время» или другое имя. Записи хранятся 30 дней.|Try "All time" or another name. Records are kept for 30 days.|Probajte „Sve vrijeme“ ili drugo ime. Zapisi se čuvaju 30 dana.
Сообщение из бота|Message from the bot|Poruka iz bota
Сообщение с сайта|Message from the site|Poruka sa sajta
Сайт|Site|Sajt
Почта|Email|Email
отправлено|sent|poslato
не отправлено|not sent|nije poslato
ошибка|error|greška
неизвестно|unknown|nepoznato
ждём ответа|waiting for an answer|čekamo odgovor
Выбрать файлы|Choose files|Izaberite datoteke
Прикреплённое изображение|Attached image|Priložena slika
Подключение пока в разработке. Оставьте заявку — мы сообщим, когда канал заработает.|Connection is still in development. Leave a request and we will let you know when the channel is available.|Povezivanje je još u razvoju. Ostavite zahtjev i obavijestićemo vas kada kanal bude dostupan.
Запросите подключение, и команда Blizu свяжется с вами, когда появится возможность.|Request access and the Blizu team will contact you when it becomes available.|Zatražite povezivanje i Blizu tim će vas kontaktirati kada bude dostupno.
Согласен передать мой контакт администраторам Blizu для связи по этому запросу.|I agree to share my contact with Blizu administrators so they can contact me about this request.|Saglasan/saglasna sam da podijelim svoj kontakt sa Blizu administratorima radi ovog zahtjeva.
Заявка отправлена|Request submitted|Zahtjev je poslat
Отправляем…|Submitting…|Šaljemo…
Запросить подключение|Request connection|Zatraži povezivanje
Для связи используется контакт, указанный в вашем профиле Blizu, или email аккаунта.|We will use the contact in your Blizu profile or your account email.|Za kontakt ćemo koristiti podatke iz vašeg Blizu profila ili e-mail naloga.
Заявка принята. Администратор получил ваш контакт и сможет связаться с вами.|Request received. The administrator has your contact and can get in touch.|Zahtjev je primljen. Administrator ima vaš kontakt i može vas kontaktirati.
Заявка сохранена. Уведомление администратору ожидает отправки.|Request saved. The administrator notification is pending.|Zahtjev je sačuvan. Obavještenje administratoru čeka slanje.
Апелляция уже отправлена|Appeal already submitted|Žalba je već poslata
Оператор рассматривает обращение. Повторно отправить апелляцию можно после ответа.|An operator is reviewing your appeal. You can submit another appeal after receiving a response.|Operater razmatra vašu žalbu. Novu žalbu možete poslati nakon odgovora.
Апелляция рассмотрена|Appeal reviewed|Žalba je razmotrena
Апелляция отклонена|Appeal declined|Žalba je odbijena
Нет отзывов|No reviews|Nema recenzija
отзывов|reviews|recenzija
Оцените участника сделки|Rate the other party|Ocijenite drugu stranu
Оценка|Rating|Ocjena
Расскажите о сотрудничестве (необязательно)|Tell others about your experience (optional)|Opišite saradnju (nije obavezno)
Опубликовать отзыв|Publish review|Objavi recenziju
Публикуем…|Publishing…|Objavljivanje…
Отзыв опубликован|Review published|Recenzija je objavljena
Вы уже оставили отзыв по этой сделке|You have already reviewed this deal|Već ste ostavili recenziju za ovaj posao
Отзывы по сделке|Deal reviews|Recenzije o poslu
Репутация|Reputation|Reputacija
оценка|rating|ocjena
Отзывы|Reviews|Recenzije
`;

const catalog = new Map(
  translated.split("\n").map((row) => {
    const [source, english, montenegrin] = row.split("|");
    return [source, { en: english, me: montenegrin }] as const;
  }),
);

export function translateUi(
  language: Language,
  source: string,
  ...values: (string | number)[]
): string {
  const prefixEnd = source.indexOf(": ");
  const prefix = prefixEnd >= 0 ? source.slice(0, prefixEnd + 1) : "";
  const prefixTranslation =
    language === "ru" ? undefined : catalog.get(prefix)?.[language];
  const text =
    language === "ru"
      ? source
      : (catalog.get(source)?.[language] ??
        (prefixTranslation
          ? prefixTranslation + source.slice(prefixEnd + 1)
          : source));
  return values.length
    ? text.replace(/\{(\d+)\}/g, (_, index) =>
        String(values[Number(index)] ?? ""),
      )
    : text;
}
