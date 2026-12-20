import { lucide } from "./icons.mjs";
import { serverRelease } from "./distribution.mjs";
import { esc } from "./html.mjs";

export const guidesRoot = "hostinger/";
export const hostingerAffiliate = "https://www.hostinger.com/vn?REFERRALCODE=SLJAIKINGASO";
const affiliate = hostingerAffiliate;
const terms = "https://www.hostinger.com/vn/legal/referral-program-agreement";

const HOSTINGER_MARK_SVG = `<svg viewBox="0 0 26 28" width="22" height="24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="m17.8175.798004v8.729406l7.0525 4.12459v-9.25917zm-17.81725511.000429v13.698467h22.93675511l-6.9786-3.8357-9.0909-.0044v-6.17182zm17.81725511 25.471867v-6.1186l-9.16098-.0064c.00855.0408-7.09448-3.8969-7.09448-3.8969l23.30786.1101v13.6982zm-17.81725567-8.9516-.00024433 8.9516 6.8675 3.5946v-8.5192z"/></svg>`;

export function hostingerPartnerBadge(compact = false) {
  return `<span class="hp-badge${compact ? " is-compact" : ""}">${HOSTINGER_MARK_SVG}<span class="hp-badge-text"><strong>HOSTINGER</strong><small>Partner</small></span></span>`;
}

export function hostingerHeroStrip(t) {
  const vi = t.lang === "vi";
  return `<aside class="partner-strip rv" aria-label="${vi ? "Đối tác chính thức Hostinger" : "Official Hostinger Partner"}">
    <div class="partner-strip-brand">${hostingerPartnerBadge()}</div>
    <div class="partner-strip-copy">
      <strong>${vi ? "Cho VNBot chạy trên VPS 24/7" : "Run VNBot on a 24/7 VPS"}</strong>
      <p>${vi ? "Giảm thêm 20% cho kỳ đầu khi đăng ký VPS đủ điều kiện qua link giới thiệu đối tác của VNBot. Xem mức giảm và điều kiện tại trang thanh toán của Hostinger." : "Get 20% off your first eligible VPS term through VNBot's official partner referral link. Check final pricing and terms at Hostinger checkout."}</p>
    </div>
    <div class="partner-strip-cta">
      <a class="btn btn-primary btn-sm" rel="sponsored noopener" href="${affiliate}">${vi ? "Xem ưu đãi VPS Hostinger" : "See Hostinger VPS offer"} ${lucide("arrow-up-right", 15)}</a>
      <span class="partner-strip-note">${vi ? "VNBot là đối tác chính thức của Hostinger" : "VNBot is an official Hostinger partner"} · <a href="${t.path}${guidesRoot}">${vi ? "Hướng dẫn cài" : "Install guide"}</a></span>
    </div>
  </aside>`;
}

export function partnersSection(t, isPreview = false) {
  const vi = t.lang === "vi";
  return `<section id="doi-tac" class="partners-section"><div class="w">
    <div class="sec-head rv">
      <span class="kicker">${vi ? "Đối tác liên kết" : "Official partner"}</span>
      <h2>${vi ? "Đối tác hạ tầng chính thức của VNBot" : "VNBot's official infrastructure partner"}</h2>
    </div>
    ${campaign(t, true, isPreview)}
    <div class="partner-cards rv">
      <a class="partner-card is-official" href="${t.path}${guidesRoot}">
        <div class="partner-card-top">${hostingerPartnerBadge(true)}<span class="partner-card-link">${vi ? "Hướng dẫn & ưu đãi" : "Guide & offer"} ${lucide("arrow-right", 15)}</span></div>
        <strong>${vi ? "Hostinger — Đối tác VPS chính thức" : "Hostinger — Official VPS Partner"}</strong>
        <p>${vi ? "Hạ tầng VPS có sẵn Docker Manager để chạy VNBot 24/7, kèm ưu đãi 20% cho kỳ đầu của khách mới đủ điều kiện." : "VPS infrastructure with built-in Docker Manager to run VNBot 24/7, with 20% off the first term for eligible new customers."}</p>
      </a>
      <a class="partner-card" href="${t.links.aiking}" rel="noopener">
        <div class="partner-card-top"><span class="partner-card-mark"><img src="/brand/aiking-group.webp" alt="AIKING" width="32" height="30" loading="lazy"><span>AIKING</span></span><span class="partner-card-link">${vi ? "Tìm hiểu AIKING" : "About AIKING"} ${lucide("arrow-up-right", 15)}</span></div>
        <strong>${vi ? "AIKING Group — Đơn vị phát triển VNBot" : "AIKING Group — Maker of VNBot"}</strong>
        <p>${vi ? "Phát triển VNBot, AIKING Store và đồng hành triển khai đội ngũ AI cho cá nhân và doanh nghiệp Việt." : "Developer of VNBot, AIKING Store, and hands-on AI deployment partner for individuals and teams."}</p>
      </a>
    </div>
    <p class="partner-legal-note">${vi ? "Chỉ biểu trưng có nhãn “Partner” thể hiện quan hệ đối tác chính thức. Tên và biểu trưng của các ứng dụng tích hợp khác thuộc quyền sở hữu của chủ sở hữu tương ứng." : "Only artwork explicitly labelled “Partner” represents an official partner relationship. Third-party app names and marks belong to their respective owners."}</p>
  </div></section>`;
}
const support = "https://www.hostinger.com/support/";
const deploy = support + "deploy-on-hostinger-button/";
const manager =
  support + "12040815-how-to-deploy-your-first-container-with-hostinger-docker-manager/";
const projects = support + "hostinger-vps-how-to-manage-your-docker-projects/";
const dns = support + "1583227-how-to-point-a-domain-to-your-vps-at-hostinger/";
const backups = support + "1583232-how-to-back-up-or-restore-a-vps-at-hostinger/";
const troubleshooting = support + "12040867-troubleshooting-common-docker-manager-issues/";
const referral = "https://www.hostinger.com/vn/referral-program";

const texts = {
  vi: {
    vps: [
      "Chọn VPS có Docker",
      "Kiểm tra bản Docker Compose của VNBot trước khi thuê VPS. Dùng Docker Manager trên Hostinger hoặc dòng lệnh trên máy chủ Linux.",
      [
        [
          "Ước lượng một ca làm việc",
          "Ghi lại số bot mở trình duyệt cùng lúc, dung lượng tệp cần giữ và thời điểm nhiều việc nhất. Nếu đã chạy thử app Desktop trên máy cá nhân, dùng mức tiêu thụ thực tế để so các gói VPS.",
        ],
        [
          "Chọn môi trường Docker (Docker Compose)",
          "Ở Hostinger, chọn VPS có Docker. Sau khi máy sẵn sàng, mở hPanel, vào VPS, chọn Quản lý (Manage) cạnh máy vừa thuê rồi tìm Docker Manager ở cột trái. Bạn cũng có thể dùng dòng lệnh Docker Compose trên bất kỳ VPS Linux nào.",
          "projects",
        ],
        [
          "Kiểm tra tổng tiền",
          "Xem giá kỳ đầu, giá gia hạn và chi phí sao lưu ở trang thanh toán trước khi xác nhận.",
        ],
      ],
    ],
    install: [
      "Cài VNBot bằng Docker Manager",
      "Chỉ bắt đầu khi có bản Docker Compose đã xác minh. Bạn giữ dữ liệu, khóa, cấu hình SMTP và tự cập nhật máy chủ.",
      [
        [
          "Chuẩn bị máy",
          "Kiểm tra đường dẫn docker-compose.yml của bản VNBot Server trước khi chọn VPS. Nếu đã có VPS với Docker, vào VPS → Manage → Docker Manager → Projects.",
          "projects",
        ],
        [
          "Mở cấu hình VNBot",
          "Trên VPS đã có, chọn Compose → Compose from URL. Dùng đường dẫn Docker Compose ở đầu bài. Nếu đi từ nút Deploy on Hostinger, đối chiếu đường dẫn đã điền với đúng phiên bản đó.",
          "compose",
        ],
        [
          "Kiểm tra rồi triển khai",
          "Đặt tên dự án để nhận ra VNBot trong danh sách, điền VNBOT_DOMAIN (tên miền của bạn), VNBOT_OWNER_EMAIL (email chủ máy) và hộp thư gửi mã đăng nhập qua SMTP_URL, EMAIL_FROM. Nếu thiếu SMTP, dừng tại đây vì bản Compose này tắt đăng nhập bằng mật khẩu. Tên miền cần trỏ về VPS và cổng 80, 443 cần mở cho HTTPS. Chọn Deploy. Ở Projects, mở dự án vừa tạo và kiểm tra các dịch vụ đã khởi động.",
          "from-url",
        ],
        [
          "Mở VNBot",
          "Dùng địa chỉ HTTPS bạn đã cấu hình cho VNBot. Kiểm tra đăng nhập bằng email chủ máy. Trước khi dùng trình duyệt của bot, quản trị viên cần cấu hình mạng trong Terminal của VPS. Dùng lệnh của bản phát hành đã xác minh để tải và kiểm tra tệp trước khi chạy. Nếu mã SHA-256 không khớp, hãy dừng lại. Đọc bài Tên miền nếu đây là lần đầu bạn truy cập máy từ bên ngoài.",
          "vnbot-sign-in",
        ],
      ],
    ],
    domain: [
      "Dùng tên miền của bạn",
      "Mở VNBot tại một địa chỉ dễ nhớ như bot.example.com, kể cả khi dùng tài khoản chưa có gói Cloud.",
      [
        [
          "Trỏ tên miền phụ",
          "Lấy địa chỉ IPv4 của VPS ở hPanel. Trong dịch vụ đang quản lý DNS, thêm bản ghi A cho tên bot trỏ vào IPv4 đó. Chỉ đổi tên miền phụ để giữ nguyên website và email đang dùng.",
          "dns-record",
        ],
        [
          "Kiểm tra tên miền",
          "Thay tên ví dụ bằng tên của bạn và chạy lệnh sau trên máy của bạn. Địa chỉ trả về phải khớp với IPv4 đã nhập.",
          null,
          "nslookup bot.example.com",
        ],
        [
          "Mở bằng HTTPS",
          "Điền tên miền vào VNBOT_DOMAIN trong dự án. Cho phép truy cập cổng 80 và 443 để Caddy cấp chứng chỉ và phục vụ HTTPS. Thử mở từ một mạng khác, kiểm tra trình duyệt chấp nhận chứng chỉ rồi đăng nhập. Chỉ xuất bản cổng web.",
        ],
      ],
    ],
    remote: [
      "Chọn cách truy cập từ xa",
      "Địa chỉ bạn mở phụ thuộc vào máy nào đang giữ dữ liệu.",
      [
        [
          "VNBot trên VPS của bạn",
          "Mở tên miền HTTPS đã trỏ tới VPS và đăng nhập vào đúng bản VNBot đó. Với tài khoản chưa có gói Cloud, bạn tự quản lý DNS, chứng chỉ và thời gian hoạt động của VPS.",
        ],
        [
          "VNBot trên Máy của bạn",
          "Nếu dùng Cổng điều khiển từ xa do AIKING cung cấp, bật Điều khiển từ xa trong VNBot khi tài khoản có quyền, giữ máy đang chạy rồi mở cổng từ thiết bị khác.",
        ],
        [
          "Làm cùng đồng nghiệp",
          "Organization quản lý thành viên và quyền. Gói Team cấp quyền theo gói cho Organization. Khi mời người vào Space, chọn đúng Space và tài khoản. Thuê một VPS chỉ cung cấp hạ tầng.",
        ],
      ],
    ],
    updates: [
      "Cập nhật bản Docker",
      "Dùng lại dự án và dữ liệu khi chuyển sang bản phát hành mới.",
      [
        [
          "Trước khi đổi phiên bản",
          "Ghi lại phiên bản trong URL Compose, tên dự án và image của dịch vụ api. Tạm dừng lịch và thao tác ghi, tạo snapshot rồi thử nâng cấp trên bản sao tách biệt. Không hạ phiên bản PostgreSQL trên ổ dữ liệu đang dùng.",
        ],
        [
          "Mở đúng dự án",
          "Trong Docker Manager → Projects, mở dự án VNBot hiện tại. Đối chiếu cấu hình phiên bản mới từ AIKING, giữ nguyên ổ lưu dữ liệu và các thiết lập riêng trước khi triển khai lại.",
          "project-status",
        ],
        [
          "Kiểm tra sau cập nhật",
          "Đối chiếu image của dịch vụ api với bản Compose mới. Đăng nhập bằng tài khoản cũ. Mở lịch sử trò chuyện, tệp đính kèm và một bot đã cài. Gửi tin nhắn thử trước khi cho bot tiếp tục lịch làm việc.",
        ],
      ],
    ],
    backup: [
      "Sao lưu và khôi phục",
      "Bản sao cần giữ được cuộc trò chuyện, tệp và các kết nối của bot.",
      [
        [
          "Chọn thời điểm",
          "Đợi các việc đang chạy hoàn tất rồi tạm dừng hoạt động ghi. Trong phần quản lý VPS, mở Backups & snapshots và kiểm tra bản sao gần nhất.",
        ],
        [
          "Tạo snapshot trước thay đổi",
          "Tạo snapshot toàn bộ VPS để giữ cùng bộ ổ lưu dữ liệu, khóa mã hóa và chứng chỉ HTTPS. Ghi lại thời điểm và phiên bản tương ứng. Lưu riêng các thông tin phục hồi ở nơi bạn kiểm soát.",
          "snapshot",
        ],
        [
          "Kiểm tra khả năng phục hồi",
          "Thử phục hồi trên máy tách biệt để tránh ghi đè VPS hiện tại. Khôi phục cùng phiên bản, cấu hình và toàn bộ volume, gồm cả key-seed. Dùng SMTP thử nghiệm để đăng nhập. Mở lại cuộc trò chuyện và tệp đã biết trước khi chạy lịch.",
          "backup-list",
        ],
      ],
    ],
    troubleshooting: [
      "Xử lý lỗi khi triển khai",
      "Bắt đầu ở bước đầu tiên chưa thành công.",
      [
        [
          "Docker Manager báo lỗi",
          "Tìm tên dự án ở Projects, rồi mở nút Terminal (Web Console) ở góc trên bên phải. Thay vnbot trong lệnh bên dưới bằng tên dự án của bạn để đọc nhật ký triển khai. Nếu có lỗi tải image, kiểm tra lại đường dẫn Compose bản phát hành.",
          "project-status",
          "cat /docker/vnbot/.build.log",
        ],
        [
          "Tên miền chưa mở được",
          "Kiểm tra IPv4, bản ghi DNS và chứng chỉ HTTPS. Nếu Projects báo dịch vụ đang chạy nhưng trình duyệt không kết nối được, đối chiếu địa chỉ công khai và cổng web.",
        ],
        [
          "Đăng nhập được nhưng không thấy bot",
          "Đối chiếu tên miền, email và Space đang mở. Trước khi tạo bot mới, kiểm tra dự án còn gắn đúng ổ dữ liệu cũ. Khi nhờ hỗ trợ, chỉ gửi thời điểm và thông báo lỗi đã che thông tin riêng.",
        ],
      ],
    ],
    cloud: [
      "VPS riêng hay VNBot Cloud?",
      "Quyết định dựa vào người sẽ chăm máy mỗi ngày.",
      [
        [
          "Bạn tự vận hành",
          "Bạn chọn nhà cung cấp VPS, quản lý tên miền và quyết định lúc cập nhật. Bot có thể làm việc lúc bạn tắt máy cá nhân nếu VPS còn chạy. Chi phí VPS do bạn trả cho nhà cung cấp.",
        ],
        [
          "Bạn dùng VNBot Cloud",
          "AIKING giữ hạ tầng hoạt động. Bạn chọn gói theo quyền lợi và nhu cầu làm việc của đội bot. Kiểm tra giá kỳ đầu, giá gia hạn và quyền lợi trước khi chọn gói.",
        ],
        [
          "Bạn vận hành cho cả đội",
          "Chọn quyền và số thành viên theo Organization. Nếu cần AIKING triển khai trên hạ tầng doanh nghiệp, xem dịch vụ Business. Nếu tự vận hành cho riêng mình, bạn vẫn có thể dùng tài khoản chưa có gói Cloud.",
        ],
      ],
    ],
  },
  en: {
    vps: [
      "Choose a Docker VPS",
      "Check the VNBot Compose release before renting a VPS. Use Docker Manager on Hostinger or the command line on a Linux server.",
      [
        [
          "Estimate your workload",
          "Count concurrent browsers, files you need to retain and peak activity. If you already run the Desktop app on your computer, use those measurements to compare VPS plans.",
        ],
        [
          "Select a Docker environment (Docker Compose)",
          "Choose a VPS with Docker. Once it is ready, open VPS in hPanel, choose Manage beside the server and find Docker Manager in the sidebar. You can also run Docker Compose directly on any Linux VPS.",
          "projects",
        ],
        [
          "Check the renewal price",
          "Review the initial total, renewal price and backup costs at checkout before confirming.",
        ],
      ],
    ],
    install: [
      "Install with Docker Manager",
      "Start only when a verified Compose release is available. You manage the data, keys, SMTP settings and server updates.",
      [
        [
          "Prepare your server",
          "Check the VNBot Server docker-compose.yml link before choosing a VPS. For an existing Docker VPS, go to VPS → Manage → Docker Manager → Projects.",
          "projects",
        ],
        [
          "Load VNBot’s configuration",
          "On an existing VPS, select Compose → Compose from URL. Paste the Docker Compose URL at the top of this guide. If you used Deploy on Hostinger, check that the prefilled URL matches that release.",
          "compose",
        ],
        [
          "Review and deploy",
          "Choose a project name, set VNBOT_DOMAIN to your hostname, VNBOT_OWNER_EMAIL to the owner email and SMTP_URL and EMAIL_FROM for sign-in mail. Stop if SMTP is unavailable. This Compose release disables password sign-in. Point the hostname to your VPS and allow ports 80 and 443 for HTTPS. Select Deploy. Open the project in Projects and check that its services started.",
          "from-url",
        ],
        [
          "Open VNBot",
          "Open the HTTPS address you configured for VNBot. Check that you can sign in with the owner email. Before using a bot computer or browser, the VPS administrator must configure networking in the VPS terminal. Use the verified release command to download and check the script before it runs. Stop if the SHA-256 check fails. See the domain guide if this is your first visit from another network.",
          "vnbot-sign-in",
        ],
      ],
    ],
    domain: [
      "Use your own domain",
      "Open your instance at an address such as bot.example.com, including with an account without a Cloud plan.",
      [
        [
          "Point a subdomain",
          "Copy the VPS IPv4 address from hPanel. At your DNS provider, create an A record named bot pointing to that IP. Using a subdomain leaves your existing website and mail in place.",
          "dns-record",
        ],
        [
          "Check the address",
          "Replace the example below with your subdomain and run it from your own computer. Compare the result with your VPS IPv4.",
          null,
          "nslookup bot.example.com",
        ],
        [
          "Open over HTTPS",
          "Set VNBOT_DOMAIN in the project. Allow ports 80 and 443 so Caddy can issue a certificate and serve HTTPS. Open the site from another network, verify the certificate and sign in. Expose only the web endpoint.",
        ],
      ],
    ],
    remote: [
      "Access from another device",
      "The address you open depends on which machine holds your data.",
      [
        [
          "Your VPS",
          "Open the HTTPS domain pointing to your server. With an account without a Cloud plan, you manage DNS, certificates and availability yourself.",
        ],
        [
          "Your computer",
          "To use AIKING’s remote access portal, enable remote access in VNBot with an eligible account. Keep the computer running and open the portal on a second device.",
        ],
        [
          "Your colleagues",
          "An Organization manages membership and permissions. The Team plan grants entitlements to that Organization. Invite colleagues to their intended Space. Renting a VPS pays for hosting.",
        ],
      ],
    ],
    updates: [
      "Update a Docker installation",
      "Keep your project and its data across releases.",
      [
        [
          "Prepare for the update",
          "Record the version in the Compose URL, project name and api image. Pause schedules and writes, take a snapshot and test the upgrade on an isolated copy. Never downgrade PostgreSQL on an existing data volume.",
        ],
        [
          "Open the existing project",
          "Open your existing VNBot project from Docker Manager → Projects. Review AIKING’s new release configuration and retain the existing volumes and private settings when redeploying.",
          "project-status",
        ],
        [
          "Verify your data",
          "Compare the api image with the new Compose file. Sign in with the original account. Open an existing conversation, attachment and bot. Send a test message before resuming scheduled work.",
        ],
      ],
    ],
    backup: [
      "Back up and recover",
      "Keep the conversations, files and connections your bots need.",
      [
        [
          "Choose a quiet time",
          "Let current tasks finish and pause writes. In the VPS management panel open Backups & snapshots and check the last backup time.",
        ],
        [
          "Take a snapshot",
          "Snapshot the whole VPS so data volumes, encryption keys and HTTPS certificates can be restored together. Record the release and time. Store your recovery information separately.",
          "snapshot",
        ],
        [
          "Verify recovery",
          "Test recovery on an isolated machine to avoid overwriting your VPS. Restore the same version, configuration and all volumes, including key-seed. Use test SMTP to sign in. Open a known conversation and file before resuming schedules.",
          "backup-list",
        ],
      ],
    ],
    troubleshooting: [
      "Troubleshoot a deployment",
      "Start with the first step that fails.",
      [
        [
          "A service fails to start",
          "Find the project name under Projects and open Terminal (Web Console) in the upper right. Replace vnbot in the command below with the project name to read its deployment log. If an image fails to download, check the release Compose URL.",
          "project-status",
          "cat /docker/vnbot/.build.log",
        ],
        [
          "The domain does not open",
          "Check the VPS IPv4, DNS record and HTTPS certificate. If the project is running but unreachable, check its public address and web port.",
        ],
        [
          "Your bots are missing",
          "Verify the domain, email and Space. Check that the original volume is still mounted before creating another bot. Redact private information from diagnostic messages.",
        ],
      ],
    ],
    cloud: [
      "Your VPS or VNBot Cloud?",
      "Choose who will take care of the server each day.",
      [
        [
          "Self-host",
          "Choose a VPS provider, manage your domain and decide when to update. Bots can work while your personal computer is off if the VPS is running. You pay the hosting provider for the VPS.",
        ],
        [
          "Use VNBot Cloud",
          "AIKING operates the infrastructure. Choose a plan for the benefits and work your team needs. Check the first term, renewal and included benefits.",
        ],
        [
          "Work with your team",
          "Choose the plan and membership for the Organization. Business is available for assisted deployment on company infrastructure. An account without a Cloud plan can still self-host for personal use.",
        ],
      ],
    ],
  },
};

const related = {
  vps: ["install", "cloud"],
  install: ["domain", "troubleshooting"],
  domain: ["remote", "install"],
  remote: ["domain", "cloud"],
  updates: ["backup", "troubleshooting"],
  backup: ["updates", "troubleshooting"],
  troubleshooting: ["install", "domain"],
  cloud: ["vps", "remote"],
};

const screenshots = {
  "dns-record": [
    "Bản ghi A trong hPanel: chọn loại, nhập tên và IPv4 của VPS",
    "An A record in hPanel: type, hostname and VPS IPv4",
    support + "4468886-how-to-manage-a-records-in-hostinger/",
  ],
  snapshot: ["Nút Create Snapshot trong hPanel", "Create Snapshot in hPanel", backups],
  "backup-list": [
    "Vị trí snapshot trong danh sách bản sao VPS",
    "The saved snapshot above the VPS backup list",
    backups,
  ],
  "project-status": [
    "Danh sách dự án và trạng thái trong Docker Manager",
    "Project list and status in Docker Manager",
    projects,
  ],
  "vnbot-sign-in": [
    "Màn hình đăng nhập trên bản thử VNBot",
    "Sign-in screen on the VNBot test instance",
  ],
  projects: ["Projects trong Docker Manager", "Projects in Docker Manager", projects],
  compose: ["Menu Compose trong Docker Manager", "The Compose menu in Docker Manager", manager],
  "from-url": [
    "Biểu mẫu Compose from URL và nút Deploy",
    "Compose from URL form and Deploy button",
    manager,
  ],
};

const langCopy = (t, vi, en) => (t.lang === "vi" ? vi : en);

function figure(t, id) {
  const [vi, en, url] = screenshots[id],
    caption = langCopy(t, vi, en);
  return `<figure class="hpanel-shot"><a href="/img/hostinger/${id}.webp"><img src="/img/hostinger/${id}.webp" loading="lazy" alt="${esc(caption)}"></a><figcaption>${esc(caption)}${url ? ` · <a href="${url}">Hostinger</a>` : ""}</figcaption></figure>`;
}

function guideSidebar(t, current) {
  const tx = texts[t.lang],
    word = langCopy(t, "Tìm bài hướng dẫn", "Search guides");
  return `<details class="guide-nav-disclosure" open><summary>${langCopy(t, "Tìm và chọn bài hướng dẫn", "Find a guide")}</summary><nav class="docs-side" aria-label="${word}" data-guide-search><a class="docs-home" href="${t.path}${guidesRoot}">${langCopy(t, "Hướng dẫn VPS", "VPS guides")}</a>
    <label hidden><input type="search" placeholder="${word}" aria-label="${word}"></label>${Object.entries(
      tx,
    )
      .map(
        ([id, [title, desc, steps]]) =>
          `<a data-guide-entry="${esc([title, desc, ...steps.map((s) => s[0])].join(" "))}" href="${t.path}${guidesRoot}${id}/"${id === current ? ' aria-current="page"' : ""}>${esc(title)}</a>`,
      )
      .join(
        "",
      )}<p hidden role="status">${langCopy(t, "Không tìm thấy bài.", "No matching guide.")}</p></nav></details>`;
}

export function codeBlock(t, cmd) {
  return `<div class="guide-command"><pre><code>${esc(cmd)}</code></pre><button type="button" data-copy>${langCopy(t, "Sao chép", "Copy")}</button><span aria-live="polite"></span></div>`;
}

function checkNetworkScript() {
  return `echo '${serverRelease.firewallSha256}  computer-network.sh' | sha256sum -c - &&\nsudo bash computer-network.sh`;
}

export function linuxDockerCommands() {
  if (!serverRelease) return [];
  return [
    `mkdir vnbot && cd vnbot &&\ncurl -fsSO ${serverRelease.composeUrl} &&\ncurl -fsSO ${serverRelease.firewallUrl}`,
    `(umask 077; set -C; cat <<'EOF' > .env
VNBOT_DOMAIN=bot.example.com
VNBOT_OWNER_EMAIL=you@example.com
SMTP_URL=smtps://user:pass@smtp.example.com:465
EMAIL_FROM=VNBot <bot@example.com>
EOF
)`,
    `echo '${serverRelease.composeSha256}  docker-compose.yml' | sha256sum -c - &&\ndocker compose config --quiet &&\n${checkNetworkScript()} &&\ndocker compose up -d --wait --wait-timeout 480`,
    `docker compose ps\ndocker compose exec -T api node -e "fetch('http://127.0.0.1:3100/health').then(r=>{console.log(r.status);if(!r.ok)process.exit(1)})"`,
  ];
}

export function guidePages(t, shell, showOffer = true, isPreview = false) {
  const tx = texts[t.lang],
    base = t.path + guidesRoot,
    label = langCopy(t, "Hướng dẫn VPS Hostinger", "Hostinger VPS guides"),
    intro = langCopy(
      t,
      "Chọn máy, triển khai bằng Docker Compose (Docker Manager) và mở đội bot từ tên miền riêng của bạn.",
      "Choose a server, deploy with Docker Compose (Docker Manager) and access your bots on your own domain.",
    );
  const ids = Object.keys(tx);
  const link = (id) => `<a href="${base}${id}/">${esc(tx[id][0])}</a>`;
  const docker = t.pages.selfHost.docker;
  const installActions = serverRelease
    ? `<div class="guide-actions"><a class="btn btn-primary" rel="sponsored noopener" href="${esc(serverRelease.deployUrl)}">Deploy on Hostinger ${lucide("arrow-up-right", 15)}</a><a href="${esc(serverRelease.composeUrl)}">Docker Compose ${esc(serverRelease.version)} ${lucide("download", 15)}</a><a href="${t.path}tu-van-hanh/#linux-docker">${langCopy(t, "Lệnh cài Linux Docker", "Linux Docker commands")} ${lucide("terminal", 15)}</a></div>`
    : `<p class="guide-subnote">${esc(docker.fallbackNote)}</p><a href="${t.path}#tai-ve">${langCopy(t, "Tải VNBot Desktop", "Download VNBot Desktop")}</a>`;

  const crumbs = (title) =>
    `<nav class="crumbs" aria-label="Breadcrumb"><a href="${t.path}">VNBot</a> / <a href="${base}">${label}</a>${title ? ` / <span>${esc(title)}</span>` : ""}</nav>`;
  const networkSetup = serverRelease
    ? codeBlock(t, `(dir=$(mktemp -d) && cd "$dir" &&\ncurl -fsSO ${serverRelease.firewallUrl} &&\n${checkNetworkScript()})`)
    : "";
  const cards = ids.map((id) => `<li>${link(id)}<p>${esc(tx[id][1])}</p></li>`).join("");

  const hub = shell(t, {
    slug: guidesRoot,
    title: label,
    description: intro,
    body: `<div class="w docs">${guideSidebar(t, "")}<article class="guide guide-hub">${crumbs("")}<h1>${label}</h1><p class="guide-lead">${intro}</p>${installActions}<ol class="guide-index">${cards}</ol>${campaign(t, showOffer, isPreview)}</article></div>`,
  });

  const sourcesByGuide = (id) => {
    if (id === "vps") return showOffer ? [manager, referral] : [manager];
    if (id === "install") return [deploy, manager];
    if (id === "domain") return [dns];
    if (id === "remote") return ["https://app.vnbot.run"];
    if (id === "updates") return [projects];
    if (id === "backup") return [backups];
    if (id === "troubleshooting") return [troubleshooting, projects];
    return [];
  };

  return [
    [guidesRoot, hub],
    ...ids.map((id, i) => {
      const [title, description, sections] = tx[id],
        slug = guidesRoot + id + "/";
      const effectiveSections =
        id === "vps" && showOffer
          ? sections.map((sec, idx) =>
              idx === 2
                ? [
                    sec[0],
                    langCopy(
                      t,
                      "Khách mới đủ điều kiện có thể xem hướng ưu đãi 20% (Mẫu) cho giao dịch đầu khi thuê VPS từ 12 tháng qua liên kết giới thiệu đối tác. Luôn kiểm tra giá kỳ đầu, giá gia hạn và chi phí sao lưu trước khi xác nhận.",
                      "Eligible new customers can preview a 20% partner offer direction (Sample) on their first VPS term of 12 months or more. Always check the initial total, renewal price and backup costs before confirming.",
                    ),
                  ]
                : sec,
            )
          : sections;

      const steps = effectiveSections
        .map(
          ([head, body, img, cmd], j) =>
            `<section id="step-${j + 1}"><h2>${esc(head)}</h2><p>${esc(body)}</p>${cmd ? codeBlock(t, cmd) : ""}${id === "install" && img === "vnbot-sign-in" ? networkSetup : ""}${img ? figure(t, img) : ""}</section>`,
        )
        .join("");
      const toc = `<nav class="guide-toc" aria-label="${langCopy(t, "Trong bài", "On this page")}"><strong>${langCopy(t, "Trong bài", "On this page")}</strong>${effectiveSections.map(([head], j) => `<a href="#step-${j + 1}">${esc(head)}</a>`).join("")}</nav>`;
      const partnerFooter =
        id === "vps"
          ? campaign(t, showOffer, isPreview)
          : showOffer
            ? `<a class="guide-partner" href="${affiliate}" rel="sponsored noopener">${langCopy(t, "Xem ưu đãi đối tác Hostinger (liên kết giới thiệu)", "View Hostinger partner offer (referral link)")} ${lucide("arrow-up-right", 15)}</a>`
            : `<a class="guide-partner" href="${t.path}tu-van-hanh/#linux-docker">${langCopy(t, "Xem lệnh cài Docker Compose cho VPS Linux", "See Linux VPS Docker Compose commands")} ${lucide("arrow-right", 15)}</a>`;

      const body = `<div class="w docs">${guideSidebar(t, id)}<article class="guide">${crumbs(title)}<h1>${esc(title)}</h1><p class="guide-lead">${esc(description)}</p>${id === "install" ? installActions : ""}<details class="mobile-toc"><summary>${langCopy(t, "Trong bài", "On this page")}</summary>${toc}</details>${steps}
    <aside class="guide-related"><h2>${langCopy(t, "Đọc tiếp", "Related guides")}</h2>${related[id].map(link).join("")}${sourcesByGuide(id).map((url) => `<a href="${url}">${url === referral ? langCopy(t, "Chương trình giới thiệu Hostinger", "Hostinger referral program") : id === "remote" ? langCopy(t, "Mở Cổng điều khiển từ xa", "Open the remote access portal") : url === deploy ? "Deploy on Hostinger" : url === manager ? "Hostinger Docker Manager" : langCopy(t, "Tài liệu Hostinger", "Hostinger documentation")} ${lucide("arrow-up-right", 15)}</a>`).join("")}</aside>
    <nav class="guide-pager">${i ? `<a rel="prev" href="${base}${ids[i - 1]}/">${lucide("arrow-left", 15)} ${esc(tx[ids[i - 1]][0])}</a>` : ""}${i < ids.length - 1 ? `<a rel="next" href="${base}${ids[i + 1]}/">${esc(tx[ids[i + 1]][0])} ${lucide("arrow-right", 15)}</a>` : ""}</nav>${partnerFooter}</article>${toc}</div>`;
      return [slug, shell(t, { slug, title, description, body })];
    }),
  ];
}

export function campaign(t, showOffer = true, isPreview = false) {
  if (!showOffer) return "";
  const vi = t.lang === "vi";
  const disclosure = vi
    ? "Liên kết giới thiệu đối tác Hostinger (AIKING có thể nhận hoa hồng khi bạn đăng ký qua liên kết này)"
    : "Hostinger partner referral link (AIKING may earn a commission if you sign up through this link)";
  const badge = isPreview && t.preview?.badge ? ` <span class="tag-sample">${esc(t.preview.badge)}</span>` : "";
  const highlights = vi
    ? [
        "Cài VNBot nhanh qua Docker Manager trên hPanel",
        "Đội bot làm việc 24/7 cả khi bạn tắt máy cá nhân",
        "Tên miền riêng, HTTPS tự động và sao lưu snapshot",
        "Toàn bộ dữ liệu nằm trên VPS bạn tự kiểm soát",
      ]
    : [
        "Fast VNBot setup via Docker Manager in hPanel",
        "Bots keep working 24/7 while your computer is off",
        "Custom domain, automatic HTTPS, and VPS snapshots",
        "All bot data stays on your own VPS",
      ];
  return `<aside class="partner-campaign" id="aiking-hostinger"><div class="campaign-copy">
    <div class="campaign-brands-row">
      <span class="campaign-aiking"><img src="/brand/aiking-group.webp" alt="AIKING" width="32" height="30"><span>AIKING</span></span>
      <span class="campaign-x" aria-hidden="true">×</span>
      ${hostingerPartnerBadge(true)}
    </div>
    <h2>${vi ? "Giảm " : ""}<strong>20<span>%</span></strong> ${vi ? "khi thuê VPS lần đầu" : "off your first VPS purchase"}${badge}</h2>
    <p>${vi ? "Dành cho khách mới chọn VPS từ 12 tháng qua liên kết giới thiệu đối tác chính thức của VNBot. Kiểm tra mức giảm và giá gia hạn trên đơn của bạn trước khi thanh toán." : "For eligible new customers on VPS terms of 12 months or more through VNBot's official partner referral link. Check your total and renewal price at Hostinger."}</p>
    <ul class="campaign-points">${highlights.map((item) => `<li>${lucide("check", 16)}<span>${esc(item)}</span></li>`).join("")}</ul>
    <div class="campaign-actions"><a class="btn btn-primary" rel="sponsored noopener" href="${affiliate}">${vi ? "Xem ưu đãi VPS Hostinger" : "See Hostinger VPS offer"} ${lucide("arrow-up-right", 15)}</a><a href="${t.path}${guidesRoot}install/">${vi ? "Xem cách cài VNBot" : "See how to install VNBot"} ${lucide("arrow-right", 15)}</a></div>
    <small>${esc(disclosure)} · <a href="${terms}">${vi ? "Điều kiện áp dụng" : "Offer terms"}</a></small></div>
    <img class="server-illustration" src="/img/hostinger/server-studio.webp" width="1050" height="788" decoding="async" alt=""></aside>`;
}

