"""Index captures reviewed during QA. Original run records and PNG files remain unchanged."""
import hashlib,json
from pathlib import Path
from collections import Counter
base=Path('artifacts/qa/defense-v2_3')
cases={'J02-tutorial-1797340062944-1d9df6','J02-full-1797340098052-296416','J02-mobile-1797340937316-2db6b9','J02-retry-1797341008410-9176b3'}
observations={
 'intro':'Lời dẫn chương và nút vào đợt đầu nằm giữa màn hình, tiêu đề tiếng Việt tự xuống dòng.',
 'landing':'Tiêu đề trên nền tối, nút chơi và đường vào phòng phân biệt được. Bản dọc còn hiện Giảng viên.',
 'catalogue':'Có đủ ba chương trên màn hình rộng, bản dọc cuộn theo thẻ. Dòng phiên bản V2.2 trong danh mục chỉ học liệu cũ.',
 'tutorial':'Bố cục ba bước có hình và nút vào hướng dẫn.',
 'pause':'Hộp tạm dừng tách khỏi nền, hai thao tác rõ. Kiểm tra chức năng giữ nguyên tick độc lập với ảnh.',
 'board':'Khu vực triển khai tách khỏi HUD. Các vòng đặt quân nằm trong bản đồ.',
 'active':'Bản đồ có đường đi và đơn vị. Thanh trạng thái tách khỏi khu vực điều khiển.',
 'won':'Hộp hoàn thành hướng dẫn hiển thị kết quả ở giữa bản đồ.',
 'c1-w1-end':'Bảng tổng kết đợt đầu hiển thị 92 HP và nút chuyển đợt trên màn hình dọc.',
 'c1-w2-end':'Cứ điểm thất thủ ở đợt 2. Có nút thử lại trong hộp kết quả.',
 'c3-w5-end':'Hộp hoàn thành cho thấy tổng điểm 7.264 và ba thành phần. Phần dưới có thể cuộn.',
 'end':'Tổng kết chương và nút chuyển chương nằm trên nền bản đồ đã làm mờ.',
 'replay':'Thanh tua và trạng thái đối chiếu có mặt. Ảnh chụp lúc bản đồ còn tải, không xác nhận được khung hình phát lại từ ảnh này.',
 'retry':'Mở lại hướng dẫn chương sau khi thua. Kiểm tra dữ liệu xác nhận 100 HP và 120 quân phí.',
 'drawer':'Dải chọn quân mở dưới bản đồ dọc, còn nút đóng và bắt đầu. Có thể cuộn để xem phần còn lại.',
 'rank':'Bảng xếp hạng cá nhân hiện trên nền tối và có nút đóng.',
 'question':'Nội dung và phương án phân tách rõ trên nền sáng. Nút xác nhận chưa bật khi chưa chọn.',
 'narrow':'Văn bản xuống dòng theo chiều dọc. Câu hỏi dài cần cuộn phần lựa chọn, các nút phía dưới vẫn nhìn thấy.',
}
entries=[]
for name in sorted(cases):
 folder=base/'P10'/name
 run=json.loads((folder/'run.json').read_text('utf-8'))
 assert run['status']=='PASS'
 for v in run['captures']:
  file=folder/v['path'];assert hashlib.sha256(file.read_bytes()).hexdigest()==v['sha256']
  st=v['state']
  key=st if st in observations else st.split('-')[-1]
  if st.startswith('item-'):key='narrow' if v['viewport']['width']<=390 else 'question'
  assert not v['overflow']
  entries.append({**v,'runId':name,'buildId':v['build'],'path':file.as_posix(),'throttle':run['cpu'],'review':'REVIEWED','finding':observations[key],'verdict':'NOT_RUN' if key=='replay' else 'PASS'})
Path('docs/defense-v2_3/qa/SOLO_VISUAL_INDEX.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(Counter(v['verdict'] for v in entries))
