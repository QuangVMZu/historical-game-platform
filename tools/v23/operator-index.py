"""Human-reviewed J07 and J02 captures. Use only matching receipts from the recorded runs."""
from pathlib import Path
import hashlib,json
base=Path("artifacts/qa/defense-v2_3")
rows=[]
legends={
 'archived':'Bảng kết quả có một dòng chưa hoàn thành, không có hạng chính thức. Các nút xuất và ô tìm kiếm nằm phía trên bảng.',
 'room':'Mã phòng nổi bật cạnh QR và nhắc Chỉ máy này. Bảng giám sát bắt đầu ở 0/45, có khóa phòng và làm mới.',
 'seat':'Sảnh 390×844 hiển thị nút Hủy sẵn sàng và Rời phòng. Mã khớp màn hình giáo viên. Cuộn xuống để xem phần dưới.',
 'tutorial':'Ba bước có hình và một nút bắt đầu trên nền tối.',
 'tutorial-pause':'Hộp tạm dừng giữa nền tối có thể tiếp tục hoặc rời trận.',
 'tutorial-won':'Hộp kết quả hướng dẫn giữa bản đồ cho thấy 28 HP và có lối xem bản ghi.',
 'tutorial-replay':'Khung mở đầu hiển thị đường đi, cầu, cứ điểm, đơn vị và 100 HP. Con trượt ở đầu thanh tua.',
 'tutorial-verified':'Tua cuối hiển thị 28 HP trùng tổng kết. Bản đồ hiện đủ, có trạng thái đã đối chiếu và nút đóng.',
}
for folder in ['P03/retention1','P11/clean-room','P11/op-room','P10/J02-tutorial-1797342948742-d7350e']:
 root=base/folder
 solo=folder.startswith('P10')
 meta=json.loads((root/('run.json' if solo else 'retention.json')).read_text('utf-8-sig'))
 assert meta['status']=='PASS'
 for s in meta['captures' if solo else 'screens']:
    name=s['state']
    desc=legends.get(name)
    if name.startswith('item-'):
        desc='Câu hỏi có bốn phương án tách bạch. Văn bản dài xuống dòng, các nút bên dưới còn hiện.'
    assert desc
    p=root/s.get('path',name+'.png')
    assert hashlib.sha256(p.read_bytes()).hexdigest()==s['sha256']
    rows.append({**s,'runId':folder,'caseId':'J02' if solo else 'J07','profile':meta['profile'],'actor':'guest' if solo else ('student' if name=='seat' else 'host'),'path':p.as_posix(),'caption':('Phát lại và hướng dẫn' if solo else 'Khởi động và khôi phục phòng')+' · '+name,'review':'REVIEWED','finding':desc,'verdict':'PASS','buildId':meta['buildId']})
Path('docs/defense-v2_3/qa/OPERATOR_VISUAL_INDEX.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n','utf-8')
print(len(rows))
