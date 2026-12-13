# UX-01 · Bàn giao backend cho Agy

Đọc [mẫu JSON từ resolver](./tests/ux-samples.json). Các URL demo và tài khoản trong mẫu đều giả. Khi hai nhánh chưa ghép, đọc file này từ worktree Codex, không import đường dẫn ngoài repo vào app.

## Panel

### Tải dữ liệu trong ticket

Panel gọi `getPanelData` khi khởi tạo. Backend đọc ticket và remote links song song, dùng lại kết quả cho các liên kết trùng trong cùng một lần tải. Frontend nhận một model hoàn chỉnh. Chỉ hiển thị kết luận sau khi resolver trả về. Giữ luồng chờ đồng bộ sau khi ghi hoặc thu hồi evidence. Xem [cách đo T14](./README.md#issue-panel-performance).

- Khi mở lại trong cùng tab, nếu có `sessionStorage` và đủ site, tài khoản, project, ticket, dòng **Last check** có thể hiện số incident trong 30 giây, số tài liệu trong 2 phút và số lớp gợi ý trong 5 phút. Tính thời hạn từ lần tải thành công trước. Trong lúc chờ, các số này có thể đã cũ. Không hiện verdict hay nút thao tác từ cache.
- Khi thiếu dữ liệu xem trước, giữ spinner. Kết quả mới thay thế toàn bộ phần chờ. Khi đọc lỗi, thiếu quyền hoặc chờ đồng bộ sau ghi, xóa bản xem trước. Sau khi thay đổi lớp hoặc evidence, chỉ lưu lại số đếm từ model mới đầy đủ.
- `getPanelData` nhận tùy chọn `{ bypassCache: true }` khi thử lại hoặc refresh, kể cả refresh sau ghi. Không thay đổi response. KVS chỉ gợi ý space để đọc sớm bằng quyền người xem trong 2 phút. Ticket, lớp, evidence và trạng thái được đọc hoặc tính lại mỗi lần.

### Dữ liệu và thao tác

- `getPanelData` giữ model cũ, thêm `nextStep` và `evidenceHistory[]`. Nếu status ngoài cùng khác ok, chỉ dùng message và trạng thái truy cập. Mẫu `multiAction`, `restricted`, `partial` minh họa ba trường hợp truy vấn trả được model.
- `nextStep` dùng các mã confirmClass, reviewIncidents, reviewActions, reviewRecurrence, addEvidence, viewEvidence, reviewAccess, retry. Agy ánh xạ sang nhãn EN. Giữ khả năng chọn action khác qua `evidenceActions[].value`.
- Gọi `getEditPermission` không payload khi cần xác nhận hoặc đổi lớp. Với gắn và thu hồi, truyền `{actionKey}` đúng ticket đang chọn. Khi đổi ticket bỏ kết quả cũ. Chỉ bật nếu `allowed === true` và thao tác hợp lệ. Mẫu editable và denied. Mã reason gồm editRequired, invalidIssue, retry. Đây là kiểm tra theo nhu cầu, tránh gọi cho từng dòng bảng. Jira vẫn kiểm tra quyền ghi theo tài khoản hiện tại. Tham khảo [Jira mypermissions](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-permissions/#api-rest-api-3-mypermissions-get).
- `submitEvidence` nhận actionKey, classId, controlId, title, url, runId, reviewer, result, executedAt. Dùng `(await view.getContext()).timezone` theo [Forge view](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/view/). Gửi thời gian ISO có offset hoặc Z. Chỉ chấp nhận PASS do reviewer khai báo. Khi bị từ chối, dùng reason và field để chỉ lỗi. Nếu lưu thành công mà verdict.status là Refresh required, chỉ tải lại.
- Lịch sử tách reviewer, confirmedBy, confirmedAt và executedAt. Giá trị null hiển thị Unknown. source manual tương ứng Manual attestation. Không suy ra CI từ URL. canRevoke chỉ thể hiện điều kiện bản ghi, phải kiểm tra thêm quyền trên action.
- `revokeEvidence` nhận `{actionKey, classId, evidenceId, reason}`. Dùng evidenceId từ lịch sử, lý do 1–500 ký tự sau trim. Mẫu revoked. Nếu accepted và refreshRequired, không gửi lại, tải lại getPanelData. Nếu có data mới, dùng model đó. Bản cũ giữ revocation gồm by, at, reason. Thay thế bằng submitEvidence riêng sau khi xác nhận thu hồi. Một run đã thu hồi có thể được nhập lại với ID bản ghi mới. Bản ghi đang hiệu lực vẫn chặn trùng.
- Lịch sử lưu ngay trong Jira issue property hiện có, chưa phải nhật ký bất biến. Chưa có migration hay chính sách lưu giữ cho project lớn. Không ghi đè mảng hỏng hoặc schemaVersion mới hơn.

## Dashboard

Gọi `getDashboardData` với `{timeZone: (await view.getContext()).timezone}`. Múi giờ chỉ dùng xếp hạng hiển thị, mặc định UTC nếu thiếu hoặc không hợp lệ. Mẫu dashboard có một class và hai action. Dùng summaryKpis.needsAttentionCount và lọc classes theo needsAttention, giữ thứ tự server. Mở rộng actions theo key, url, summary, nextStep. Hàng đợi chưa phân loại vẫn độc lập.

Rank 0 là Challenged, 1 là quá hạn, 2 là thiếu evidence, 3 là còn lại. Rank 1 so ngày cũ nhất trong các action chưa xử lý. Hòa thì xét ưu tiên Jira cao nhất trong lớp (Highest, High, Medium, Low, Lowest, sau đó chưa biết), tên và classId. Hạn hôm nay, thiếu hoặc bị ẩn không tính quá hạn. Owner và hiển thị hạn đầy đủ thuộc UX-05.

## UX-01C2 · Cấu hình đề xuất

| Khóa trong cấu hình version 1 | Mặc định hiện hành | Nguồn |
|---|---|---|
| incidentType, incidentLabel | incident, incident, bỏ qua hoa thường | src/services/project-search.js |
| actionLabel | corrective-action | src/services/project-search.js |
| staleRunbook | beforeLatestPostmortem, không có ngưỡng số ngày | src/rules/learning-rules.js |
| controlSources | ldd.seed.controlId rồi dòng Control trong description | src/services/atlassian-data.js |
| demoControls | stripe-circuit-breaker, db-pool-ceiling-circuit-breaker, cache-warmup-schema-validation | scripts/seed/seed-data.mjs |

Giữ ưu tiên seed.kind, sau đó nhãn action, sau đó issue type/nhãn incident hoặc class đã xác nhận. Control payment-request-validation là mẫu sai để kiểm tra từ chối. Không dùng danh sách demo làm whitelist. Khi làm UX-08, đọc cấu hình theo project, với giá trị mặc định trên cho project chưa cấu hình. Đây là thiết kế, chưa thay đổi hành vi phân loại.

## Kiểm tra lại

Chạy npm test bằng Node 24. Để tạo lại dữ liệu mẫu, đặt biến môi trường LDD_EXPORT_UX_FIXTURE=1 chỉ trong lần chạy tests/verification.test.mjs. Thời gian và UUID thay đổi theo lần chạy. Không đưa biến này vào môi trường Forge.
