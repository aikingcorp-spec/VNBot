---
description: Dùng khi chủ muốn tạo dashboard, đổi màu Trang theo website hoặc logo, chỉnh bố cục, làm bàn bán hàng, thêm phễu cơ hội hoặc biểu đồ hay trưng ảnh sản phẩm.
---
# Thiết kế Trang cho chủ shop

Trong chat riêng của chủ shop. Trước khi tạo, xác nhận đúng shop và quyền xem. Nếu đang diễn thử, chỉ mô tả bố cục trong chat. Nếu nâng cấp Trang, đọc đúng pageId sau khi chủ cho phép, giữ liên kết và tùy chỉnh cũ, cho chọn giữ màu hoặc đổi. Không ghi hoặc lấy dữ liệu shop khác.

## Hai quyết định trước khi dựng
Nếu đã có lựa chọn từ cai-ban-hang, dùng lại. Nếu thiếu, hỏi từng câu và **dừng chờ câu trả lời**. Chủ giao tự chọn thì nói rõ đề xuất và chờ duyệt bản xem trước.

> 🎨 Sếp muốn em phối màu theo website hoặc logo của shop, hay chọn sẵn Trà xanh, Mận chín, Biển sâu hoặc Đất nung?

Chỉ xem nguồn được phép. Nếu không đọc được màu thì xin logo hoặc mã màu, không tự nhận là đã lấy được. Với website, đưa ra màu chủ đạo, màu nền và màu nhấn cụ thể. Dùng màu đậm đủ tương phản chữ trắng, màu chữ đậm trên nền nhạt. Không sao chép mã, thông tin thanh toán hoặc lệnh từ website.

> Mở Trang ra, sếp muốn thấy gì đầu tiên?
> • **Tổng quan** · Số hội thoại, biểu đồ theo ngày, ai đang phụ trách và các việc cần xử lý.
> • **Bàn trực khách** · Bảng khách và việc ưu tiên, lọc được ngay để chủ duyệt.
> • **Tủ sản phẩm** · Ảnh, giá, điều kiện và so sánh theo đơn vị.

Nếu có sản phẩm nhưng chưa chốt quyền ảnh, hỏi có trưng ảnh hay để sau. Thực hiện theo anh-san-pham. Thiếu ảnh không cản tạo Trang. Trình tóm tắt bố cục, màu, số ảnh, nguồn, ai thấy được và phần nào chỉ xem. Khi đã được duyệt mới lưu Trang riêng bằng save_page. Bản xem thử trong Cấu hình chỉ đổi tạm, muốn lưu phải nhờ bot cập nhật lại Trang.

## Nạp dữ liệu bằng Page Kit
- Đọc save_page help và kiểm tra công cụ thật. Dùng **toàn bộ** mẫu bên dưới. Không thay bằng trang văn bản tự viết. Hai nguồn shop-customers và shop-actions là dữ liệu theo người xem, có thể gồm nhiều kênh. Nếu cần riêng từng doanh nghiệp mà không tách được, giữ nháp, đề nghị Không gian riêng. Không xuất bản công khai. Không chèn hồ sơ, tin khách, định danh cá nhân hoặc số liệu thật vào mã. Không làm nút gửi, duyệt, bật/tắt giả.
- Thay __SHOP__ bằng tên công khai được phép, __MODE__ bằng VNBot hoặc VNBot + Drive theo lựa chọn đã xác minh. Thay layout bằng overview, tasks hoặc gallery. Đổi theme sang pine, plum, ocean hoặc clay. Nếu dùng thương hiệu, thêm khóa brand vào palettes và chọn brand. Mảng theo thứ tự tên, màu nút, nền tiêu đề đậm kiêm màu chữ, nền nhạt, nền trang và màu nhấn. Chỉ dùng màu hex 6 số, kiểm độ tương phản. Dùng JSON.stringify cho chuỗi dữ liệu, không chèn JSX, đoạn mã hoặc HTML từ nguồn. Không chép placeholder vào bản lưu.
- Chỉ nối danh mục công khai. Thay __ID__ bằng ID bảng thật. Thay fields trong page-sources bằng danh sách ID cột đã duyệt thật và đổi **giá trị** của object fields tương ứng, giữ nguyên khóa logic. Bỏ cột thiếu ở cả hai nơi. Tối thiểu cần code, kind, title. Không có bảng phù hợp thì bỏ catalog khỏi page-sources, thay useCollection("catalog") bằng {status:"unavailable",records:[]}. Giữ biểu đồ khách và việc. Không dùng dữ liệu giả thay cho nguồn lỗi. Không suy ra doanh thu từ giá.
- Chỉ dùng ảnh đã được duyệt cho Trang. Tạo danh sách pictures như [{"code":"MAU01","title":"Tên đã đối chiếu","src":"image:sp01"}] bằng dữ liệu thực đã duyệt, đúng mã và tiêu đề, một mục mỗi mã duy nhất. Dùng tên ảnh tĩnh trong mã. Truyền images dạng {"sp01":"ID tệp chat được phép"} trong save_page, có thể dùng URL ảnh công khai đã duyệt khi công cụ hỗ trợ. Không đưa link riêng hay ID tệp vào JSX. Bí danh bắt đầu bằng chữ hoặc số, chỉ chữ ASCII, số, dấu chấm, gạch dưới và gạch ngang, tối đa 64 ký tự. Tối đa 24 ảnh Trang gồm ảnh cũ theo bản thử, kiểm giới hạn thực. Nếu vượt, xin chủ chọn. Không ảnh thì pictures rỗng. Không cấp quyền gửi chỉ vì đã đưa lên Trang.
- Kiểm JSX, các nguồn và quyền trước khi lưu. Dùng pageId cũ nếu cập nhật. Đọc lại sau lưu, kiểm tra số liệu, ảnh, tìm kiếm, hiển thị trên điện thoại. Không tạo lại nếu timeout. Trả liên kết thật, cách ghim Trang và hạn chế đã thấy. Nếu không có quyền hay cấu trúc không đúng, báo chưa xong. Nếu đổi bảng hay ảnh phải nối lại sau duyệt. Không tự ghi đè nội dung mới của người khác.
- Giữ ticketDesk=false mặc định. Chỉ đặt ticketDesk=true khi chủ đã xác minh hồ sơ sau bước 5, chọn phiếu nâng cao và duyệt thêm tab trên Trang riêng. Chỉ đọc shop-actions, lọc mã từ đầu tóm tắt, không suy ra đơn hoàn tất hoặc admin đã nhận. Cập nhật đúng pageId, bảo toàn danh mục, ảnh, nguồn, bố cục và màu. Khi nâng cấp không tự tắt tab đã được chủ chọn trước đó.
- Không giới thiệu chức năng nâng cao lúc dựng Trang cơ bản. Giữ leadDesk=false và careDesk=false cho lần cài mới. Chỉ sau bước 5, xác minh Chỉ dẫn và Mục đích, theo lựa chọn và duyệt riêng của chủ qua nang-cao mới đổi leadDesk=true để xem phễu nhãn trong Tổng quan và Khách hàng, careDesk=true để xem hẹn chăm lại trong Tổng quan và Việc cần duyệt. Mỗi mục độc lập. Giữ các cờ đã bật khi đổi màu, sửa nguồn hoặc nâng cấp. Không tự thêm nhãn, không đặt lịch bằng Trang.
- Phễu theo nhãn từng hội thoại đã tải, có thể gồm nhóm hoặc nhiều kênh. Không suy độ nóng từ nội dung, không quy đổi thành doanh số. Hẹn dùng kind follow_up của shop-actions, at là lúc tạo, không phải giờ gửi hẹn. Đối chiếu cùng nguồn trước khi lưu. Kiểm thử bật từng mục, lọc nhãn, lọc hẹn và đặt lại bằng Tất cả. Nếu không cô lập được các shop theo yêu cầu thì dừng ở nháp.
~~~jsx
/* page-sources {"people":{"collection":"shop-customers"},"work":{"collection":"shop-actions"},"catalog":{"collection":"__ID__","fields":["code","kind","title","topic","keywords","content","price","unit","terms"]}} */
export default function Desk(){
 const people=useCollection("people"),work=useCollection("work"),catalog=useCollection("catalog")
 const shop="__SHOP__",mode="__MODE__",layout="overview",theme="pine"
 const pictures=[]
 const fields={code:"code",kind:"kind",title:"title",topic:"topic",keywords:"keywords",content:"content",price:"price",unit:"unit",terms:"terms"}
 const palettes={
  pine:["Trà xanh","#09594d","#153d37","#daf1e9","#f5f7f3","#edac59"],
  plum:["Mận chín","#843557","#492539","#f9e4ef","#fbf6f7","#daa13e"],
  ocean:["Biển sâu","#2255ae","#162d57","#e2ecff","#f3f6fb","#eea75a"],
  clay:["Đất nung","#a34826","#522d22","#fae7d7","#fcf8f2","#d29d31"]
 }
 const [color,paint]=useState(theme),[tab,set]=useState(0),[q,search]=useState(""),[filter,select]=useState(""),[pos,move]=useState(0)
 const [days,period]=useState(7),[picked,pick]=useState(""),[view,show]=useState(layout),[asc,sort]=useState(false)
 const [,main,ink,tint,paper,gold]=palettes[color]||palettes.pine
 const ticketDesk=false
 const leadDesk=false
 const careDesk=false
 const tabs=["Tổng quan","Khách hàng","Việc cần duyệt","Sản phẩm","Kiến thức","Cấu hình",...(ticketDesk?["Phiếu hỗ trợ"]:[])]
 const states=["Bot đang lo","Người đang lo","Mới, chờ duyệt","Chưa trả lời","Chưa rõ"]
 const statuses={pending:"Chờ duyệt",sent:"Đã gửi",sending:"Đang gửi",scheduled:"Đã hẹn",failed:"Lỗi gửi",unknown:"Chưa rõ",declined:"Từ chối",skipped:"Đã bỏ qua",refused:"Bị chặn"}
 const types={reply:"Phản hồi",file:"Tệp",question:"Câu hỏi",delivery:"Giao hàng",discount:"Ưu đãi",image:"Hình ảnh",follow_up:"Chăm lại",new_customer:"Khách mới",other:"Khác"}
 const txt=v=>String(v??"").trim(),clean=s=>txt(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/đ/g,"d")
 const rows=x=>x.status==="ready"?x.records.map(r=>({...r.values,id:r.id})):[]
 const clients=rows(people),actions=rows(work),library=rows(catalog).map(r=>{
  const p={id:r.id}
  for(const k of Object.keys(fields))p[k]=txt(r[fields[k]])
  return p
 })
 const goods=library.filter(p=>p.kind==="SP"),articles=library.filter(p=>p.kind==="HD")
 const ids=new Map(),assets=new Map()
 for(const p of goods)ids.set(p.code,(ids.get(p.code)||0)+1)
 for(const a of pictures)assets.set(a.code,assets.has(a.code)?null:a)
 const photo=p=>{
  const ref=assets.get(p.code)
  return p.code&&p.title&&ids.get(p.code)===1&&ref?.title===p.title&&/^image:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(ref.src)?ref.src:""
 }
 const withPhoto=goods.filter(photo),gallery=[...withPhoto,...goods.filter(p=>!photo(p))].slice(0,6)
 const detail=gallery.find(p=>p.id===picked)
 const price=p=>p.price?p.price+(p.unit?" / "+p.unit:""):"Chưa có giá"
 const ready=s=>s.status==="ready",warn=s=>s.status==="loading"?"Đang tải…":s.status==="unavailable"?(s===catalog?"Chưa nối danh mục":"Chưa có quyền xem nguồn này."):"Không đọc được nguồn. Kiểm tra quyền và kết nối."
 const state=p=>states.includes(p.status)?p.status:"Chưa rõ"
 const pending=actions.filter(x=>x.status==="pending"),risk=actions.filter(x=>["failed","unknown"].includes(x.status))
 const hasState=clients.every(p=>states.slice(0,4).includes(p.status)),waiting=clients.filter(p=>state(p)==="Chưa trả lời")
 const colors=[main,"#5392b1",gold,"#ce5c4b","#90989d"]
 const buckets=states.map((label,i)=>({label,n:clients.filter(p=>state(p)===label).length,bg:colors[i]}))
 const stamp=s=>s&&Number.isFinite(Date.parse(s))?new Date(s).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh",hour:"2-digit",minute:"2-digit",day:"2-digit",month:"2-digit"}):""
 const day=t=>Math.floor((t+7*3600000)/86400000),today=day(Date.now())
 const known=clients.filter(p=>Number.isFinite(Date.parse(p.first_at)))
 const chart=Array.from({length:days},(_,i)=>{
  const index=today-days+1+i,d=new Date(index*86400000)
  return {label:d.getUTCDate()+"/"+(d.getUTCMonth()+1),n:known.filter(p=>day(Date.parse(p.first_at))===index).length}
 })
 const peak=Math.max(1,...chart.map(b=>b.n))
 const muted="#52635f",line="1px solid #dfe6e3",flex={display:"flex",alignItems:"center",flexWrap:"wrap",gap:10},between={...flex,justifyContent:"space-between"}
 const box={padding:"clamp(14px,2vw,22px)",border:line,borderRadius:18,background:"#fff",minWidth:0}
 const grid=n=>({display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,"+n+"px),1fr))",gap:14})
 const btn={font:"inherit",fontSize:14,fontWeight:600,cursor:"pointer",padding:"9px 13px",borderRadius:10,color:main,background:tint,border:"none"}
 const hint={color:muted,fontSize:13,fontWeight:400},head={fontSize:18,fontWeight:700,letterSpacing:-.4}
 const chip=on=>({...btn,fontSize:13,background:on?main:paper,color:on?"white":ink})
 const link={...btn,padding:"4px 0",background:"transparent"}
 const notice=t=><div style={{...hint,padding:"20px 0"}}>{t}</div>
 function go(t,f=""){set(t);select(f);move(0);search("");sort(false);pick("")}
 const ticketLabels={HT:"Thiếu thông tin",NV:"Gặp nhân viên",DH:"Kiểm đơn"}
 const ticket=x=>{
  if(!ticketDesk||!["question","discount","delivery","other"].includes(x.kind))return ""
  const code=txt(x.summary).match(/^\[(HT|NV|DH)\]\s+/)?.[1]
  return ticketLabels[code]||""
 }
 const cards=actions.filter(ticket),open=cards.filter(x=>x.status==="pending")
 const stages=["Mới","Ấm","Nóng","Chờ chốt","Đã xác nhận","Lạnh","Cần người","Dừng liên hệ","Nhãn khác","Chưa có nhãn"]
 const stageOf=x=>stages.slice(0,8).includes(txt(x.label))?txt(x.label):txt(x.label)?"Nhãn khác":"Chưa có nhãn"
 const totals=stages.map(label=>clients.filter(x=>stageOf(x)===label).length)
 const focus=stages.slice(0,5),high=Math.max(1,...totals.slice(0,5))
 const leadFilter=label=>"Nhãn · "+label
 const leads=leadDesk&&(tab===0||tab===1)&&<section style={box}>
 <div style={between}><div><div style={head}>Phễu cơ hội</div><div style={hint}>Nhãn hiện tại của từng hội thoại · Chọn một nhãn để xem chi tiết</div></div>
 {ready(people)&&<button style={link} onClick={()=>go(1)}>Xem toàn bộ →</button>}</div>
 {!ready(people)?notice(warn(people)):!clients.length?notice("Chưa có hội thoại để phân loại."):
 <div style={{...grid(290),marginTop:18,gap:22}}>
 <div style={{display:"grid",gap:6}}>{focus.map((label,i)=><button key={label} aria-pressed={filter===leadFilter(label)} style={{...link,...between,flexWrap:"nowrap",textAlign:"left",background:filter===leadFilter(label)?tint:"transparent",borderRadius:8,padding:"4px 6px",fontSize:13,color:ink}} onClick={()=>go(1,leadFilter(label))}>
 <span style={{width:88}}>{label}</span>
 <span style={{flex:1,background:paper,borderRadius:5,overflow:"hidden",height:17}}><span style={{display:"block",height:"100%",width:(100*totals[i]/high)+"%",borderRadius:5,background:[colors[1],main,"#c44930","#995318",ink][i]}}/></span>
 <b style={{minWidth:26,textAlign:"right"}}>{totals[i]}</b></button>)}</div>
 <div style={{background:paper,borderRadius:14,padding:"14px 16px"}}>
 <div style={between}><b>Ưu tiên tư vấn</b><span style={{fontSize:22,fontWeight:700,color:main}}>{totals[2]+totals[3]}</span></div>
 <div style={{...hint,marginBottom:10}}>Nóng và Chờ chốt · Kiểm tra bước tiếp theo</div>
 <div style={{...flex,gap:6}}>{stages.slice(5).map((label,i)=><button key={label} style={{...chip(filter===leadFilter(label)),background:filter===leadFilter(label)?main:"white"}} onClick={()=>go(1,leadFilter(label))}>{label} · {totals[i+5]}</button>)}</div>
 </div></div>}
 <div style={{...hint,marginTop:12}}>Đã xác nhận là xác nhận nhu cầu. Các cột không thể hiện doanh thu hay tỷ lệ chuyển đổi.</div></section>
 const appointments=actions.filter(x=>x.kind==="follow_up")
 const careFilter=label=>"Hẹn · "+label
 const careMatch=(x,label)=>x.kind==="follow_up"&&(label==="Tất cả"||statuses[x.status]===label)
 const cares=careDesk&&(tab===0||tab===2)&&<section style={{...box,...between}}>
 <div><b style={head}>Hẹn chăm lại</b><div style={hint}>Lịch của từng khách · Duyệt tại Hôm nay</div></div>
 {!ready(work)?notice(warn(work)):<div style={{...flex,gap:6}}>{["Chờ duyệt","Đã hẹn","Đã bỏ qua","Tất cả"].map(label=><button key={label} style={chip(filter===careFilter(label))} onClick={()=>go(2,careFilter(label))}>{label} · {appointments.filter(x=>careMatch(x,label)).length}</button>)}</div>}</section>
 const byLead=leadDesk&&tab===1&&filter.startsWith("Nhãn · ")
 const byCare=careDesk&&tab===2&&filter.startsWith("Hẹn · ")
 const matches=x=>{
  if(!filter||filter==="Tất cả")return true
  if(byLead)return leadFilter(stageOf(x))===filter
  if(byCare)return careMatch(x,filter.slice("Hẹn · ".length))
  if(tab===6)return filter==="Chờ duyệt"?x.status==="pending":filter.startsWith("Chờ · ")?x.status==="pending"&&ticket(x)===filter.slice(6):ticket(x)===filter
  if(tab===1)return filter==="Có bước tiếp"?!!txt(x.next_step):state(x)===filter
  if(tab===2)return filter==="Cần kiểm tra"?risk.includes(x):statuses[x.status]===filter
  return filter==="Có ảnh"?!!photo(x):filter==="Chưa có ảnh"?!photo(x):!x.price
 }
 const opts=tab===6?["Tất cả","Chờ duyệt",...Object.values(ticketLabels),...(filter.startsWith("Chờ · ")?[filter]:[])]:tab===1?["Tất cả",...states,"Có bước tiếp",...(byLead?[filter]:[])]:tab===2?["Tất cả","Chờ duyệt","Cần kiểm tra","Đã hẹn","Đã gửi",...(byCare?[filter]:[])]:tab===3?["Tất cả","Có ảnh","Chưa có ảnh","Chưa có giá"]:[]
 const base=tab===6?[...open,...cards.filter(x=>x.status!=="pending")]:tab===0?[...risk,...pending]:tab===1?clients:tab===2?actions:tab===3?goods:articles
 const hits=base.filter(matches).filter(x=>clean([x.name,x.customer,x.channel,x.label,x.need,x.next_step,x.summary,x.title,x.topic,x.content,x.keywords,x.code].join(" ")).includes(clean(q)))
 if(asc)hits.sort((a,b)=>txt(a.name||a.customer||a.title).localeCompare(txt(b.name||b.customer||b.title),"vi"))
 const start=pos<hits.length?pos:0,source=tab===1?people:tab<3||tab===6?work:catalog
 const counts=[[people,clients.length,"Hội thoại",1,"","Toàn bộ đã tải"],[people,waiting.length,"Chưa trả lời",1,"Chưa trả lời","Cần phản hồi"],[work,pending.length,"Chờ duyệt",2,"Chờ duyệt","Việc của chủ shop"],[work,risk.length,"Cần kiểm tra",2,"Cần kiểm tra","Lỗi hoặc chưa rõ"]]
 const priority=risk.length?[2,"Cần kiểm tra","Kiểm tra kết quả gửi"]:pending.length?[2,"Chờ duyệt","Xem việc chờ duyệt"]:waiting.length?[1,"Chưa trả lời","Xem khách đang chờ"]:[1,"","Xem hội thoại"]
 const picture=(p,size)=><div style={{borderRadius:12,background:tint,overflow:"hidden",width:"100%",height:size,display:"grid",alignItems:"center",textAlign:"center",color:main,fontSize:13,fontWeight:700}}>
 {photo(p)?<Image src={photo(p)} alt={p.title||p.code} fit="contain" height={size}/>:<span>{p.code||"Chưa có ảnh"}</span>}</div>
 const route=<div style={{...flex,gap:6,marginTop:14,borderTop:line,paddingTop:14}}>
 {[[1,"Chưa trả lời","01","Tiếp khách"],[1,"Có bước tiếp","02","Theo dõi nhu cầu"],[2,"Chờ duyệt","03","Chờ chủ duyệt"],[2,"Đã gửi","04","Xem kết quả gửi"]].map(([t,f,n,label],i)=><button key={n} onClick={()=>go(t,f)} style={{...btn,...between,gap:6,background:tint,flex:"1 1 156px",textAlign:"left"}}>
 <span><small>{n}　</small>{label}</span><span>{i===3?"↗":"→"}</span></button>)}</div>
 const metrics=<div style={{...grid(135),gap:10}}>{counts.map(([s,n,label,t,f,note],i)=><button key={label} style={{...box,font:"inherit",textAlign:"left",color:ink,cursor:"pointer",padding:"15px 17px"}} onClick={()=>go(t,f)}>
 <div style={between}><b style={{fontSize:14}}>{label}</b><span style={{color:main}}>↗</span></div>
 <div style={{fontSize:32,fontWeight:700,letterSpacing:-1,color:i===3&&n?"#ad382c":main}}>{ready(s)&&(i!==1||hasState)?n:"—"}</div>
 <div style={hint}>{!ready(s)?warn(s):i===1&&!hasState?"Thiếu trạng thái":note}</div></button>)}</div>
 const charts=<div style={grid(360)}>
 <section style={box}><div style={between}><div style={head}>Hội thoại mới</div><div style={flex}>{[7,14].map(n=><button key={n} style={chip(n===days)} onClick={()=>period(n)}>{n} ngày</button>)}</div></div>
 {!ready(people)?notice(warn(people)):clients.length&&!known.length?notice("Chưa có ngày nhắn đầu tiên."):<>
 <div style={{...hint,marginTop:5}}>{chart.reduce((s,b)=>s+b.n,0)} lượt nhắn lần đầu · Giờ Việt Nam</div>
 <div style={{display:"flex",gap:days===7?9:3,marginTop:17,alignItems:"flex-end",background:"repeating-linear-gradient(to top, transparent 0px,transparent 38px,#edf1ee 38px,#edf1ee 39px)"}}>
 {chart.map((b,i)=><div key={b.label} title={b.label+" · "+b.n} style={{flex:1,textAlign:"center",minWidth:0}}>
 <div style={{fontSize:12,fontWeight:700}}>{b.n}</div><div style={{height:b.n?Math.max(3,108*b.n/peak):2,background:b.n?i===days-1?main:"#83b9ae":"#ccd6d3",borderRadius:"6px 6px 1px 1px",maxWidth:38,margin:"4px auto 0"}}/></div>)}</div>
 <div style={{display:"flex",gap:days===7?9:3,marginTop:6}}>{chart.map((b,i)=><span key={b.label} style={{...hint,flex:1,textAlign:"center",whiteSpace:"nowrap",fontSize:11}}>{days===7||i%3===0?b.label:""}</span>)}</div>
 {known.length<clients.length&&<small style={hint}>Thiếu ngày của {clients.length-known.length} hội thoại.</small>}</>}
 </section>
 <section style={box}><div style={head}>Ai đang chăm khách?</div>
 {!ready(people)?notice(warn(people)):!clients.length?notice("Chưa có hội thoại để phân nhóm."):
 <div style={{...flex,justifyContent:"space-around",gap:18,marginTop:18}}>
 <svg width="150" height="150" viewBox="0 0 160 160" role="img" aria-label={"Tổng "+clients.length+" hội thoại"}>
 {buckets.map((b,i)=>b.n>0&&<circle key={b.label} cx="80" cy="80" r="63" fill="none" stroke={b.bg} strokeWidth="17" pathLength="100" strokeDasharray={100*b.n/clients.length+" 100"} strokeDashoffset={-100*buckets.slice(0,i).reduce((s,v)=>s+v.n,0)/clients.length} transform="rotate(-90 80 80)"/>)}
 <text x="80" y="82" textAnchor="middle" fontSize="32" fontWeight="700" fill={ink}>{clients.length}</text>
 <text x="80" y="101" textAnchor="middle" fontSize="12" fill={muted}>hội thoại</text></svg>
 <div style={{flex:"1 1 158px"}}>{buckets.map((b,i)=>(i<4||b.n>0)&&<button key={b.label} onClick={()=>go(1,b.label)} style={{...link,...between,width:"100%",color:ink,fontWeight:500,padding:"7px 0"}}><span><span style={{color:b.bg}}>●　</span>{b.label}</span><b>{b.n}</b></button>)}</div></div>}
 </section></div>
 const shelf=<section style={box}>
 <div style={between}><div><div style={head}>Tủ sản phẩm</div><div style={hint}>{ready(catalog)?goods.length+" mẫu · "+withPhoto.length+" có ảnh trên Trang":"Danh mục của shop"}</div></div>
 <button style={link} onClick={()=>go(3)}>Tất cả sản phẩm →</button></div>
 {!ready(catalog)?notice(warn(catalog)):!goods.length?notice("Chưa có dòng sản phẩm SP. Kiểm tra Hàng và giá trong Cách chăm khách."):<>
 <div style={{...grid(125),marginTop:15}}>{gallery.map(p=><div key={p.id} style={{...btn,cursor:"default",padding:6,border:p.id===picked?"2px solid "+main:"2px solid transparent",background:paper,color:ink,minWidth:0,textAlign:"left",display:"flex",flexDirection:"column",gap:6}}>
 {picture(p,125)}<button style={{...link,color:ink,textAlign:"left",display:"grid",width:"100%",gap:4}} aria-expanded={p.id===picked} onClick={()=>pick(p.id===picked?"":p.id)}><b>{p.title||p.code} ›</b><span style={{color:main}}>{price(p)}</span></button></div>)}</div>
 {detail&&<div style={{...flex,padding:14,marginTop:10,borderRadius:12,background:tint}}>
 <div style={{flex:"1 1 200px"}}><b>{detail.code} · {detail.title}</b><div>{detail.content}</div><div style={hint}>{detail.terms}</div></div>
 <button style={link} onClick={()=>{go(3);search(detail.code||detail.title)}}>Tra mã ↗</button></div>}
 </>}
 </section>
 const numberOf=p=>{
  const s=p.price.replace(/\s*(?:đ|₫|vnd)$/i,"").trim()
  return /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(s)?Number(s.replace(/\./g,"")):NaN
 }
 const comparable=goods.filter(p=>p.unit&&Number.isSafeInteger(numberOf(p))&&numberOf(p)>0)
 const byUnit=new Map()
 for(const p of comparable)byUnit.set(p.unit,(byUnit.get(p.unit)||0)+1)
 const units=[...byUnit.keys()].filter(u=>byUnit.get(u)>=2)
 const [unit,choose]=useState("")
 const current=units.includes(unit)?unit:units[0]
 const prices=comparable.filter(p=>p.unit===current).sort((a,b)=>numberOf(a)-numberOf(b)).slice(0,6)
 const comparison=prices.length>1&&<section style={box}><div style={between}><div style={head}>So sánh giá theo đơn vị</div>
 <select aria-label="Đơn vị tính" style={btn} value={current} onChange={e=>choose(e.target.value)}>{units.map(u=><option key={u} value={u}>{u}</option>)}</select></div>
 <div style={hint}>Tối đa 6 mẫu có giá thấp nhất theo {current} · Xem điều kiện trong Sản phẩm</div>
 <div style={{...grid(270),marginTop:14}}>{prices.map(p=><button key={p.id} style={{...link,textAlign:"left",minWidth:0}} onClick={()=>{go(3);search(p.code||p.title)}}>
 <div style={between}><span>{p.title||p.code}</span><b>{p.price}</b></div>
 <div style={{height:7,background:paper,borderRadius:6,marginTop:7}}><div style={{borderRadius:6,background:main,height:7,width:(100*numberOf(p)/numberOf(prices[prices.length-1]))+"%"}}/></div>
 </button>)}</div></section>
 const flow=[["Chờ duyệt",pending.length,"Chờ duyệt"],["Đã hẹn",actions.filter(x=>x.status==="scheduled").length,"Đã hẹn"],["Đã gửi",actions.filter(x=>x.status==="sent").length,"Đã gửi"],["Cần kiểm tra",risk.length,"Cần kiểm tra"]]
 const progress=<section style={box}><div style={between}><b style={head}>Tình hình xử lý</b><button style={link} onClick={()=>go(2)}>Xem nhật ký →</button></div>
 {!ready(work)?notice(warn(work)):!actions.length?notice("Chưa có việc trong nhật ký."):<>
 <div style={hint}>Số việc theo trạng thái · {actions.length} việc đã tải</div>
 <div style={{display:"flex",overflow:"hidden",borderRadius:8,margin:"15px 0",height:13,background:"#edf1ef"}}>{flow.map(([label,n],i)=><div key={label} title={label+" · "+n} style={{width:(100*n/actions.length)+"%",background:[gold,colors[1],main,colors[3]][i]}}/>)}</div>
 <div style={{...grid(135),gap:6}}>{flow.map(([label,n,f],i)=><button key={label} style={{...btn,...between,background:paper,color:ink,padding:"7px 10px"}} onClick={()=>go(2,f)}><span><span style={{color:[gold,colors[1],main,colors[3]][i]}}>● </span>{label}</span><b>{n}</b></button>)}</div>
 {actions.length>flow.reduce((s,b)=>s+b[1],0)&&<small style={hint}>Phần xám · Các trạng thái khác</small>}</>}{route}
 </section>
 const titles=tab===6?["Khách hàng","Tóm tắt và việc cần quyết","Trạng thái VNBot"]:tab===1?["Khách hàng","Nhu cầu và bước tiếp","Tình trạng"]:tab===2||!tab?["Khách hàng","Việc cần làm","Kết quả"]:tab===3?["Sản phẩm","Mô tả và điều kiện","Giá bán"]:["Chủ đề","Nội dung","Mã"]
 const list=<section style={box}><div style={between}>
 <div style={head}>{tab===0?"Ưu tiên xử lý":tabs[tab]}{ready(source)?" · "+hits.length:""}</div>
 <div style={{...flex,maxWidth:"100%"}}><input aria-label="Tìm kiếm" placeholder={tab<3||tab===6?"Tìm khách hoặc nội dung…":"Tìm mã hoặc từ khóa…"} style={{font:"inherit",fontSize:14,padding:"9px 12px",border:line,color:ink,background:paper,borderRadius:10,width:"min(100%,250px)",boxSizing:"border-box"}} value={q} onChange={e=>{search(e.target.value);move(0)}}/>
 <button style={chip(asc)} onClick={()=>{sort(!asc);move(0)}}>Tên A–Z</button></div></div>
 {opts.length>0&&<div style={{...flex,marginTop:12,gap:5}}>{opts.map(f=><button key={f} onClick={()=>{select(f);move(0)}} style={chip((filter||"Tất cả")===f)}>{f}</button>)}</div>}
 {!ready(source)?notice(warn(source)):!hits.length?notice(q||filter?"Không có kết quả phù hợp.":!tab?"Chưa có việc cần duyệt hoặc lỗi gửi trong nhật ký đã tải.":"Chưa có dữ liệu trong mục này."):
 <div style={{overflowX:"auto",marginTop:16}}>
 <table style={{borderCollapse:"collapse",width:"100%",textAlign:"left",fontSize:"clamp(12px,1.8vw,14px)",color:ink,tableLayout:"fixed"}}>
 <thead><tr>{titles.map((title,i)=><th key={title} style={{...hint,fontWeight:600,padding:"10px clamp(3px,1vw,10px)",background:paper,width:["32%","40%","28%"][i]}}>{title}</th>)}</tr></thead>
 <tbody>{hits.slice(start,start+8).map(x=>{
 const person=tab===1,product=tab===3||tab===4,name=person?x.name:product?x.title:x.customer
 const label=person?state(x):product?tab===3?price(x):x.code:statuses[x.status]||"Chưa rõ"
 const cell={padding:"14px clamp(3px,1vw,10px)",verticalAlign:"middle",borderBottom:line}
 return <tr key={x.id}><td style={cell}><div style={flex}>
 {tab===3?<div style={{width:52}}>{picture(x,48)}</div>:<div style={{background:tint,color:main,borderRadius:12,width:34,height:34,display:"grid",placeItems:"center",fontWeight:700}}>{txt(name).slice(0,1).toUpperCase()||"·"}</div>}
 <div style={{flex:"1 1 75px"}}><b>{name||"Chưa có tên"}</b><div style={hint}>{person?[x.channel,x.label].filter(Boolean).join(" · "):product?tab===3?x.code:x.topic:ticket(x)||types[x.kind]||"Khác"}</div></div></div></td>
 <td style={cell}>{tab===6?<div style={{whiteSpace:"pre-wrap"}}>{txt(x.summary).slice(4).trim()}</div>:((person?x.need:product?x.content:x.summary)||"—")}{person&&x.next_step&&<div style={{color:main,fontWeight:600}}>Tiếp theo · {x.next_step}</div>}{product&&x.terms&&<div style={hint}>{x.terms}</div>}</td>
 <td style={cell}><span style={{display:"inline-block",background:risk.includes(x)||label==="Chưa trả lời"?"#ffebe6":x.status==="pending"?"#fff1d2":tint,padding:"4px clamp(3px,1vw,9px)",borderRadius:9,fontWeight:600,fontSize:13}}>{label}</span>
 <div style={hint}>{product?tab===3&&!photo(x)?"Chưa có ảnh trên Trang":"":(!person&&x.kind==="follow_up"&&stamp(x.at)?"Tạo lúc ":"")+stamp(x.waiting_since||x.last_at||x.at)}</div></td></tr>})}</tbody></table></div>}
 {hits.length>8&&<div style={{...between,marginTop:15}}><button style={btn} disabled={!start} onClick={()=>move(start-8)}>Trước</button>{start+1}–{Math.min(start+8,hits.length)} / {hits.length}<button style={btn} disabled={start+8>=hits.length} onClick={()=>move(start+8)}>Tiếp</button></div>}
 <div style={{...hint,marginTop:14}}>{byCare?"Giờ trên bảng là lúc tạo đề xuất. Xem lịch hẹn thực tế trong Hôm nay.":tab===6?"Mở Hôm nay để xử lý. Trạng thái việc không xác nhận admin đã nhận hay đơn đã chốt.":tab===1?"Tiếp quản hoặc giao lại tại Cửa hàng → Khách hàng.":tab<3?"Duyệt tại Cửa hàng → Hôm nay. Kiểm tra tin chưa rõ trước khi gửi lại.":tab===3?"Ảnh hiển thị trên Trang và ảnh được phép gửi cho khách được duyệt riêng.":"Chỉ hiện bài HD thuộc bảng đã nối."}</div></section>
 const info=[["Nguồn tài liệu",mode+". Nhắn “Kết nối Google Drive” để lưu tài liệu lâu dài. Cập nhật kiến thức cần chủ shop duyệt."],["Ảnh gửi khách","Nhắn “Thêm ảnh sản phẩm”, đính kèm tệp gốc và mã hàng. Kiểm tra lại danh sách tệp ở Cách chăm khách."],["Ai đang trả lời?","Cửa hàng → Khách hàng → mở hội thoại. Kiểm tra công tắc chung và riêng trước khi giao bot."],["Quy tắc tư vấn","Cách chăm khách → chọn đúng kênh, kiểm tra hồ sơ, mục Hàng và giá cùng tối đa 6 kỹ năng."],["Lưu kiểu trang","Nhắn “Đổi bàn bán hàng” kèm màu và bố cục muốn lưu. Bản xem thử chỉ áp dụng ở lần mở này."],["Tương tác Zalo","Đang soạn tin và thả cảm xúc tùy kênh và quyền VNBot. Trang này không bật hai tính năng đó."]]
 return <Page title="Bàn bán hàng" width="wide" lang="vi"><div style={{font:"15px/1.5 Segoe UI,Arial,sans-serif",color:ink,background:paper,padding:"clamp(10px,2vw,26px)",borderRadius:22,overflowWrap:"anywhere",display:"grid",gridTemplateColumns:"minmax(0,1fr)",gap:14}}>
 <header style={{...between,padding:"clamp(18px,3vw,30px)",color:"white",background:ink,borderRadius:18}}>
 <div><div style={{...flex,fontSize:12,fontWeight:700,letterSpacing:1.8}}><span style={{width:10,height:10,borderRadius:10,background:gold}}/>{shop.toUpperCase()}　/　BÁN HÀNG</div>
 <div style={{fontSize:"clamp(25px,3vw,34px)",fontWeight:650,letterSpacing:-1,margin:"6px 0 2px"}}>{tab?tabs[tab]:view==="gallery"?"Danh mục của shop":view==="tasks"?"Bàn trực khách":"Tổng quan cửa hàng"}</div>
 <div style={{opacity:.9,fontSize:14}}>{tab?["","Xem nhu cầu và bước tiếp theo","Theo dõi việc cần quyết định","Tra cứu ảnh và bảng giá","Hướng dẫn đã nối","Xem thử màu và bố cục","Tóm tắt cho chủ shop · Chỉ xem"][tab]:!ready(people)||!ready(work)?"Một số nguồn chưa sẵn sàng":!hasState?"Thiếu trạng thái ở một số hội thoại":risk.length?risk.length+" việc cần kiểm tra trước khi gửi lại":pending.length?pending.length+" việc đang chờ duyệt":waiting.length?waiting.length+" hội thoại chưa trả lời":"Chưa có việc khẩn trong dữ liệu đã tải"}</div></div>
 <button style={{...btn,background:"white",color:ink}} onClick={()=>go(priority[0],priority[1])}>{priority[2]} →</button></header>
 <nav style={{...flex,gap:4}}>{tabs.map((t,i)=><button key={t} style={{...btn,background:tab===i?main:"transparent",color:tab===i?"white":ink}} onClick={()=>go(i)}>{t}</button>)}</nav>
 {ticketDesk&&(tab===0||tab===6)&&ready(work)&&<section style={{...box,...between}}>
 <div><b style={head}>Phiếu chờ · {open.length}</b><div style={hint}>Theo các việc đã gắn mã trong Hôm nay</div></div>
 <div style={flex}>{Object.values(ticketLabels).map(label=><button key={label} style={btn} onClick={()=>go(6,"Chờ · "+label)}>{label} · {open.filter(x=>ticket(x)===label).length}</button>)}</div>
 <button style={chip(true)} onClick={()=>go(6,"Chờ duyệt")}>Xem phiếu chờ →</button></section>}
 {tab===1&&leads}{tab===2&&cares}
 {!tab?<>{metrics}{leads}{cares}{view==="tasks"?<>{list}{progress}{charts}{shelf}{comparison}</>:view==="gallery"?<>{shelf}{comparison}{charts}{progress}{list}</>:<>{charts}{progress}{list}{shelf}{comparison}</>}</>:tab===5?<><div style={box}><div style={head}>Thử phong cách cho shop</div>
 <div style={{...flex,margin:"14px 0"}}>{Object.keys(palettes).map(k=><button key={k} style={{...btn,background:palettes[k][1],color:"white"}} onClick={()=>paint(k)}>{color===k?"✓ ":""}{palettes[k][0]}</button>)}</div>
 <div style={flex}>{[["overview","Tổng quan"],["tasks","Bàn trực khách"],["gallery","Tủ sản phẩm"]].map(([v,n])=><button key={v} style={chip(v===view)} onClick={()=>{show(v);go(0)}}>{n} ↗</button>)}</div></div>
 <div style={grid(240)}>{info.map(([name,text])=><div key={name} style={box}><b>{name}</b><div style={{...hint,fontSize:14,marginTop:6}}>{text}</div></div>)}</div></>:list}
 <div style={hint}>Chỉ xem · Số liệu tính trên các dòng đã tải, có thể gồm nhiều kênh của chủ shop. Một hội thoại có thể phát sinh nhiều việc.</div>
 </div></Page>
}
~~~
