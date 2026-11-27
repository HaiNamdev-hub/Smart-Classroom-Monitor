<template>
  <section class="academic-page">
    <header><div><small>QUẢN LÝ ĐÀO TẠO</small><h1>Quản lý khoa</h1><p>Danh sách khoa và số ngành trực thuộc.</p></div><button @click="open()">+ Thêm khoa</button></header>
    <div class="filters"><input v-model="search" placeholder="Tìm mã hoặc tên khoa" @input="queueSearch" /><button v-if="search" @click="search=''; load(1)">Đặt lại</button></div>
    <p v-if="error" class="error">{{ error }}</p><p v-else-if="loading">Đang tải…</p>
    <div v-else class="table-wrap"><table><thead><tr><th>Mã khoa</th><th>Tên khoa</th><th>Số ngành</th><th>Mô tả</th><th>Thao tác</th></tr></thead><tbody><tr v-for="item in items" :key="item.id"><td>{{ item.ma_khoa }}</td><td>{{ item.ten_khoa }}</td><td>{{ item.nganhs_count }}</td><td>{{ item.mo_ta || '—' }}</td><td><button @click="open(item)">Sửa</button><button class="danger" @click="remove(item)">Xóa</button></td></tr><tr v-if="!items.length"><td colspan="5">Chưa có dữ liệu.</td></tr></tbody></table></div>
    <footer><span>{{ total }} khoa · trang {{ page }}/{{ lastPage }}</span><button :disabled="page<=1" @click="load(page-1)">Trước</button><button :disabled="page>=lastPage" @click="load(page+1)">Sau</button></footer>
    <Teleport to="body"><div v-if="modal" class="overlay" @click.self="modal=false"><form class="dialog" @submit.prevent="save"><h2>{{ editing ? 'Sửa khoa' : 'Thêm khoa' }}</h2><label>Mã khoa<input v-model.trim="form.ma_khoa" required maxlength="255" /></label><label>Tên khoa<input v-model.trim="form.ten_khoa" required maxlength="255" /></label><label>Mô tả<textarea v-model="form.mo_ta" /></label><p v-if="formError" class="error">{{ formError }}</p><div class="actions"><button type="button" @click="modal=false">Hủy</button><button :disabled="saving">{{ saving ? 'Đang lưu…' : 'Lưu' }}</button></div></form></div></Teleport>
  </section>
</template>
<script>
import api, { apiError } from '../../../services/api'
export default {
  data: () => ({ items: [], search: '', page: 1, lastPage: 1, total: 0, loading: false, saving: false, error: '', formError: '', modal: false, editing: null, timer: null, form: { ma_khoa: '', ten_khoa: '', mo_ta: '' } }),
  mounted() { this.load() }, beforeUnmount() { clearTimeout(this.timer) },
  methods: {
    queueSearch() { clearTimeout(this.timer); this.timer = setTimeout(() => this.load(1), 350) },
    async load(page = this.page) { this.loading = true; this.error = ''; try { const { data } = await api.get('/admin/khoa', { params: { search: this.search || undefined, page } }); this.items = data.data; this.page = data.current_page; this.lastPage = data.last_page; this.total = data.total } catch (error) { this.error = apiError(error) } finally { this.loading = false } },
    open(item = null) { this.editing = item; this.formError = ''; this.form = item ? { ma_khoa: item.ma_khoa, ten_khoa: item.ten_khoa, mo_ta: item.mo_ta || '' } : { ma_khoa: '', ten_khoa: '', mo_ta: '' }; this.modal = true },
    async save() { if (this.saving) return; this.saving = true; this.formError = ''; try { if (this.editing) await api.put(`/admin/khoa/${this.editing.id}`, this.form); else await api.post('/admin/khoa', this.form); this.modal = false; await this.load(this.editing ? this.page : 1) } catch (error) { this.formError = apiError(error) } finally { this.saving = false } },
    async remove(item) { if (!confirm(`Xóa khoa ${item.ten_khoa}?`)) return; try { await api.delete(`/admin/khoa/${item.id}`); await this.load() } catch (error) { this.error = apiError(error) } },
  },
}
</script>
<style scoped>
.academic-page{color:#334155}.academic-page header{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px}.academic-page small{color:#315de5;letter-spacing:.12em}.academic-page h1{margin:6px 0;color:#1e293b}.academic-page p{color:#64748b}.academic-page button{border:0;border-radius:8px;padding:9px 13px;background:#315de5;color:white;cursor:pointer}.filters{display:flex;gap:10px;margin-bottom:14px}.filters input,.dialog input,.dialog textarea{box-sizing:border-box;width:100%;padding:10px;border:1px solid #e2e8f0;border-radius:7px;background:white;color:#334155}.filters input{max-width:420px}.table-wrap{overflow:auto;background:white;border:1px solid #e8edf5;border-radius:12px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:13px;border-bottom:1px solid #edf1f7}th{color:#64748b;font-size: var(--font-size-xs);background:#f8fafc}td button{margin-right:6px}.academic-page button.danger{background:#b54452}.academic-page footer{display:flex;justify-content:flex-end;align-items:center;gap:9px;padding:12px}.academic-page footer span{margin-right:auto;color:#64748b}.academic-page button:disabled{opacity:.5}.error{color:#b42332!important}.overlay{position:fixed;inset:0;z-index:11000;display:grid;place-items:center;padding:18px;background:#0f172a88;backdrop-filter:blur(3px)}.dialog{width:min(520px,100%);max-height:90vh;overflow:auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;background:white;color:#334155}.dialog h2{margin-top:0;color:#1e293b}.dialog label{display:block;margin:14px 0;color:#475569}.dialog input,.dialog textarea{display:block;margin-top:6px}.actions{display:flex;justify-content:flex-end;gap:9px;margin-top:20px}@media(max-width:600px){.academic-page header{align-items:flex-start;gap:10px;flex-direction:column}}
</style>
