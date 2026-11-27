<template>
  <div class="user-page">
    <div v-if="supportDataWarning" class="support-data-warning" role="status">
      {{ supportDataWarning }}
    </div>
    <!-- =========================
         HEADER
    ========================== -->
    <div class="page-header">
      <div>
        <p class="page-label">
          QUẢN LÝ HỆ THỐNG
        </p>

        <h1>Quản lý người dùng</h1>

        <p class="page-description">
          Quản lý tài khoản, vai trò và trạng thái người dùng trong hệ thống.
        </p>
      </div>

      <button
        class="btn-add"
        @click="openCreateModal"
      >
        <span>+</span>
        Thêm người dùng
      </button>
    </div>

    <!-- =========================
         STATISTICS
    ========================== -->
    <div class="stats">
      <!-- Tổng người dùng -->
      <div class="stat-card">
        <div class="stat-icon blue">
          ♙
        </div>

        <div>
          <span>Tổng người dùng</span>
          <h3>{{ totalUsers }}</h3>
          <p>Tài khoản trong hệ thống</p>
        </div>
      </div>

      <!-- Giảng viên -->
      <div class="stat-card">
        <div class="stat-icon purple">
          ♙
        </div>

        <div>
          <span>Giảng viên</span>
          <h3>{{ countRole('giang_vien') }}</h3>
          <p>Trong trang hiện tại</p>
        </div>
      </div>

      <!-- Sinh viên -->
      <div class="stat-card">
        <div class="stat-icon green">
          ♙
        </div>

        <div>
          <span>Sinh viên</span>
          <h3>{{ countRole('sinh_vien') }}</h3>
          <p>Trong trang hiện tại</p>
        </div>
      </div>

      <!-- Đang hoạt động -->
      <div class="stat-card">
        <div class="stat-icon orange">
          ✓
        </div>

        <div>
          <span>Đang hoạt động</span>
          <h3>{{ countStatus('hoat_dong') }}</h3>
          <p>Trong trang hiện tại</p>
        </div>
      </div>
    </div>

    <!-- =========================
         FILTER
    ========================== -->
    <div class="filter-card">
      <!-- Search -->
      <div class="search-box">
        <span>⌕</span>

        <input
          v-model="search"
          type="text"
          placeholder="Tìm theo tên hoặc email..."
        />
      </div>

      <!-- Vai trò -->
      <select v-model="roleFilter">
        <option value="">
          Tất cả vai trò
        </option>

        <option
          v-for="role in roles"
          :key="role.id"
          :value="role.id"
        >
          {{ formatRole(role.ten_vai_tro) }}
        </option>
      </select>

      <!-- Trạng thái -->
      <select v-model="statusFilter">
        <option value="">
          Tất cả trạng thái
        </option>

        <option value="hoat_dong">
          Hoạt động
        </option>

        <option value="khong_hoat_dong">
          Không hoạt động
        </option>

        <option value="bi_khoa">
          Bị khóa
        </option>
      </select>

      <button
        v-if="hasFilter"
        class="btn-reset"
        @click="resetFilters"
      >
        Đặt lại
      </button>
    </div>

    <!-- =========================
         TABLE
    ========================== -->
    <div class="table-card">
      <!-- Loading -->
      <div
        v-if="loading"
        class="state-message"
      >
        Đang tải dữ liệu...
      </div>

      <!-- Error -->
      <div
        v-else-if="errorMessage"
        class="state-message error"
      >
        {{ errorMessage }}

        <button
          class="btn-retry"
          @click="getUsers"
        >
          Thử lại
        </button>
      </div>

      <!-- Empty -->
      <div
        v-else-if="users.length === 0"
        class="state-message"
      >
        Không tìm thấy người dùng.
      </div>

      <!-- Data -->
      <template v-else>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>NGƯỜI DÙNG</th>
                <th>EMAIL</th>
                <th>VAI TRÒ</th>
                <th>TRẠNG THÁI</th>
                <th>NGÀY TẠO</th>
                <th>THAO TÁC</th>
              </tr>
            </thead>

            <tbody>
              <tr
                v-for="user in users"
                :key="user.id"
              >
                <!-- Người dùng -->
                <td>
                  <div class="user-info">
                    <div class="avatar">
                      {{ getInitial(user.ho_ten) }}
                    </div>

                    <div class="user-name">
                      <strong>
                        {{ user.ho_ten }}
                      </strong>

                      <span>
                        ID: #{{ user.id }}
                      </span>
                      <span v-if="user.sinh_vien?.ma_sinh_vien">
                        MSSV: {{ user.sinh_vien.ma_sinh_vien }} · {{ user.sinh_vien.nganh?.ten_nganh || 'Chưa có ngành' }}
                      </span>
                    </div>
                  </div>
                </td>

                <!-- Email -->
                <td>
                  <span class="email">
                    {{ user.email }}
                  </span>
                </td>

                <!-- Vai trò -->
                <td>
                  <span
                    class="role-badge"
                    :class="
                      roleClass(
                        user.vai_tro?.ten_vai_tro
                      )
                    "
                  >
                    {{
                      formatRole(
                        user.vai_tro?.ten_vai_tro
                      )
                    }}
                  </span>
                </td>

                <!-- Trạng thái -->
                <td>
                  <span
                    class="status-badge"
                    :class="
                      statusClass(
                        user.trang_thai
                      )
                    "
                  >
                    <span class="dot"></span>

                    {{
                      formatStatus(
                        user.trang_thai
                      )
                    }}
                  </span>
                </td>

                <!-- Ngày tạo -->
                <td>
                  {{ formatDate(user.created_at) }}
                </td>

                <!-- Actions -->
                <td>
                  <div class="actions">
                    <button
                      class="btn-edit"
                      title="Chỉnh sửa"
                      @click="openEditModal(user)"
                    >
                      ✎
                    </button>

                    <button
                      class="btn-delete"
                      title="Xóa"
                      @click="deleteUser(user)"
                    >
                      ♲
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- =========================
             PAGINATION
        ========================== -->
        <div class="pagination-container">
          <div class="pagination-info">
            Hiển thị
            <strong>
              {{ paginationFrom }}
            </strong>
            -
            <strong>
              {{ paginationTo }}
            </strong>
            trong
            <strong>
              {{ totalUsers }}
            </strong>
            người dùng
          </div>

          <div
            v-if="lastPage > 1"
            class="pagination"
          >
            <button
              :disabled="currentPage === 1"
              @click="changePage(currentPage - 1)"
            >
              ‹
            </button>

            <button
              v-for="page in paginationPages"
              :key="page"
              :class="{
                active: page === currentPage
              }"
              @click="changePage(page)"
            >
              {{ page }}
            </button>

            <button
              :disabled="
                currentPage === lastPage
              "
              @click="
                changePage(currentPage + 1)
              "
            >
              ›
            </button>
          </div>
        </div>
      </template>
    </div>

    <Teleport to="body">
    <!-- =========================
         MODAL ADD / EDIT
    ========================== -->
    <div
      v-if="showModal"
      class="modal-overlay"
      @click.self="closeModal"
    >
      <div class="admin-crud-modal" role="dialog" aria-modal="true" aria-labelledby="admin-user-modal-title">
        <!-- Modal header -->
        <div class="admin-crud-modal-header">
          <div>
            <h2 id="admin-user-modal-title">
              {{
                editingUser
                  ? 'Chỉnh sửa người dùng'
                  : 'Thêm người dùng'
              }}
            </h2>

            <p>
              {{
                editingUser
                  ? 'Cập nhật thông tin tài khoản người dùng.'
                  : 'Tạo tài khoản mới cho hệ thống.'
              }}
            </p>
          </div>

          <button
            type="button"
            class="close-button"
            @click="closeModal"
          >
            ×
          </button>
        </div>

        <!-- Form -->
        <form @submit.prevent="saveUser">
          <!-- Họ tên -->
          <div class="form-group">
            <label>
              Họ và tên
              <b>*</b>
            </label>

            <input
              v-model="form.ho_ten"
              type="text"
              maxlength="255"
              placeholder="Nhập họ và tên"
              required
            />
          </div>

          <!-- Email -->
          <div class="form-group">
            <label>
              Email
              <b>*</b>
            </label>

            <input
              v-model="form.email"
              type="email"
              maxlength="255"
              placeholder="example@gmail.com"
              required
            />
          </div>

          <!-- Vai trò + trạng thái -->
          <div class="form-row">
            <div class="form-group">
              <label>
                Vai trò
                <b>*</b>
              </label>

              <select
                v-model="form.vai_tro_id"
                required
              >
                <option
                  value=""
                  disabled
                >
                  Chọn vai trò
                </option>

                <option
                  v-for="role in roles"
                  :key="role.id"
                  :value="role.id"
                >
                  {{
                    formatRole(
                      role.ten_vai_tro
                    )
                  }}
                </option>
              </select>
            </div>

            <div class="form-group">
              <label>
                Trạng thái
                <b>*</b>
              </label>

              <select
                v-model="form.trang_thai"
                required
              >
                <option value="hoat_dong">
                  Hoạt động
                </option>

                <option value="khong_hoat_dong">
                  Không hoạt động
                </option>

                <option value="bi_khoa">
                  Bị khóa
                </option>
              </select>
            </div>
          </div>

          <template v-if="selectedRoleName === 'sinh_vien'">
            <div class="form-row">
              <div class="form-group">
                <label>Khoa <b>*</b></label>
                <select v-model="form.khoa_id" required>
                  <option value="" disabled>Chọn khoa</option>
                  <option v-for="faculty in faculties" :key="faculty.id" :value="faculty.id">{{ faculty.ma_khoa }} — {{ faculty.ten_khoa }}</option>
                </select>
              </div>
              <div class="form-group">
                <label>Ngành <b>*</b></label>
                <select v-model="form.nganh_id" required :disabled="!form.khoa_id">
                  <option value="" disabled>Chọn ngành</option>
                  <option v-for="department in filteredDepartments" :key="department.id" :value="department.id">{{ department.ma_nganh }} — {{ department.ten_nganh }}</option>
                </select>
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>MSSV <b>*</b></label>
                <input v-model.trim="form.ma_sinh_vien" maxlength="50" required placeholder="Ví dụ: SV0001" />
              </div>
              <div class="form-group">
                <label>Năm trúng tuyển <b>*</b></label>
                <input v-model.number="form.nam_trung_tuyen" type="number" min="1900" :max="new Date().getFullYear() + 1" required />
              </div>
            </div>
            <div class="form-group">
              <label>Lớp học tham gia <small>(không bắt buộc; chọn nhiều lớp)</small></label>
              <div class="class-select-list">
                <label v-for="classItem in availableClasses" :key="classItem.id" class="class-option">
                  <input v-model="form.lop_hoc_ids" type="checkbox" :value="classItem.id" />
                  <span><strong>{{ classItem.ma_lop }}</strong> · {{ classItem.ten_lop }}</span>
                </label>
                <p v-if="availableClasses.length === 0" class="empty-classes">Chưa có lớp học để chọn.</p>
              </div>
              <small>Lớp không có quan hệ khoa/ngành trong schema nên danh sách không bị lọc theo khoa.</small>
            </div>
          </template>

          <!-- Password -->
          <div class="form-group">
            <label>
              Mật khẩu

              <b v-if="!editingUser">
                *
              </b>
            </label>

            <input
              v-model="form.password"
              type="password"
              minlength="8"
              maxlength="255"
              :required="!editingUser"
              :placeholder="
                editingUser
                  ? 'Để trống nếu không đổi mật khẩu'
                  : 'Nhập mật khẩu (ít nhất 8 ký tự)'
              "
            />

            <small v-if="editingUser">
              Để trống nếu bạn không muốn thay đổi mật khẩu.
            </small>
          </div>

          <!-- Error modal -->
          <div
            v-if="formError"
            class="form-error"
          >
            {{ formError }}
          </div>

          <!-- Footer -->
          <div class="admin-crud-modal-footer">
            <button
              type="button"
              class="btn-cancel"
              :disabled="saving"
              @click="closeModal"
            >
              Hủy
            </button>

            <button
              type="submit"
              class="btn-save"
              :disabled="saving"
            >
              {{
                saving
                  ? 'Đang lưu...'
                  : editingUser
                    ? 'Lưu thay đổi'
                    : 'Thêm người dùng'
              }}
            </button>
          </div>
        </form>
      </div>
    </div>
    </Teleport>
  </div>
</template>

<script>
import api, {
  apiError,
} from '../../../services/api'

export default {
  data() {
    return {
      /* =========================
         STATE
      ========================== */

      loading: true,
      saving: false,

      errorMessage: '',
      supportDataWarning: '',
      formError: '',

      /* =========================
         DATA
      ========================== */

      users: [],
      roles: [],
      departments: [],
      faculties: [],
      classes: [],

      /* =========================
         FILTER
      ========================== */

      search: '',
      roleFilter: '',
      statusFilter: '',

      searchTimer: null,

      /* =========================
         PAGINATION
      ========================== */

      currentPage: 1,
      lastPage: 1,
      totalUsers: 0,
      perPage: 10,
      userListRequestId: 0,

      /* =========================
         MODAL
      ========================== */

      showModal: false,
      editingUser: null,

      /* =========================
         FORM
      ========================== */

      form: {
        ho_ten: '',
        email: '',
        password: '',
        vai_tro_id: '',
        trang_thai: 'hoat_dong',
        ma_sinh_vien: '',
        khoa_id: '',
        nganh_id: '',
        nam_trung_tuyen: new Date().getFullYear(),
        lop_hoc_ids: [],
      },
    }
  },

  /* =========================
     COMPUTED
  ========================== */

  computed: {
    filteredDepartments() {
      return this.departments.filter((item) => String(item.khoa_id) === String(this.form.khoa_id))
    },
    availableClasses() { return this.classes },
    selectedRoleName() {
      return this.roles.find((role) => String(role.id) === String(this.form.vai_tro_id))?.ten_vai_tro || ''
    },
    hasFilter() {
      return Boolean(
        this.search ||
        this.roleFilter ||
        this.statusFilter
      )
    },

    paginationPages() {
      const pages = []

      const start = Math.max(
        1,
        this.currentPage - 2
      )

      const end = Math.min(
        this.lastPage,
        this.currentPage + 2
      )

      for (
        let page = start;
        page <= end;
        page++
      ) {
        pages.push(page)
      }

      return pages
    },

    paginationFrom() {
      if (this.totalUsers === 0) {
        return 0
      }

      return (
        (this.currentPage - 1) *
          this.perPage +
        1
      )
    },

    paginationTo() {
      return Math.min(
        this.currentPage *
          this.perPage,
        this.totalUsers
      )
    },
  },

  /* =========================
     WATCH
  ========================== */

  watch: {
    'form.khoa_id'(value, oldValue) {
      if (oldValue && String(value) !== String(oldValue) && !this.filteredDepartments.some((item) => String(item.id) === String(this.form.nganh_id))) this.form.nganh_id = ''
    },
    search() {
      clearTimeout(
        this.searchTimer
      )

      this.searchTimer =
        setTimeout(() => {
          this.currentPage = 1
          this.getUsers()
        }, 400)
    },

    roleFilter() {
      this.currentPage = 1
      this.getUsers()
    },

    statusFilter() {
      this.currentPage = 1
      this.getUsers()
    },
  },

  /* =========================
     MOUNTED
  ========================== */

  mounted() {
    this.getData()
  },

  beforeUnmount() {
    clearTimeout(
      this.searchTimer
    )
    this.userListRequestId++
  },

  methods: {
    /* =========================
       INITIAL DATA
    ========================== */

    async getData() {
      this.loading = true
      this.errorMessage = ''
      this.supportDataWarning = ''

      try {
        await Promise.allSettled([
          this.getUsers(false),
          this.getRoles(),
          this.getDepartments(),
          this.getFaculties(),
          this.getClasses(),
        ])
      } catch (error) {
        this.errorMessage =
          apiError(error)

        console.error(
          'Lỗi tải dữ liệu:',
          error
        )
      } finally {
        this.loading = false
      }
    },

    /* =========================
       GET USERS
    ========================== */

    async getUsers(
      showLoading = true
    ) {
      const requestId = ++this.userListRequestId
      if (showLoading) {
        this.loading = true
      }

      this.errorMessage = ''

      try {
        const params = {
          page: this.currentPage,
        }

        /* Search */

        const keyword =
          this.search.trim()

        if (keyword) {
          params.search = keyword
        }

        /* Role filter */

        if (this.roleFilter) {
          params.vai_tro_id =
            this.roleFilter
        }

        /* Status filter */

        if (this.statusFilter) {
          params.trang_thai =
            this.statusFilter
        }

        const {
          data,
        } = await api.get(
          '/admin/nguoi-dung',
          {
            params,
          }
        )

        if (requestId !== this.userListRequestId) return

        /*
          Laravel paginate(10)

          {
            current_page: 1,
            data: [],
            last_page: 1,
            per_page: 10,
            total: 0
          }
        */

        this.users =
          data.data ?? []

        this.currentPage =
          data.current_page ?? 1

        this.lastPage =
          data.last_page ?? 1

        this.totalUsers =
          data.total ?? 0

        this.perPage =
          data.per_page ?? 10

      } catch (error) {
        if (requestId !== this.userListRequestId) return
        this.errorMessage =
          apiError(error)

        console.error(
          'Lỗi tải người dùng:',
          error
        )
      } finally {
        if (showLoading && requestId === this.userListRequestId) {
          this.loading = false
        }
      }
    },

    /* =========================
       GET ROLES
    ========================== */

    async getRoles() {
      try {
        const {
          data,
        } = await api.get(
          '/admin/vai-tro'
        )

        /*
          Hỗ trợ:
          []
          { data: [] }
          { vai_tro: [] }
        */

        if (Array.isArray(data)) {
          this.roles = data
          return
        }

        this.roles =
          data.data ??
          data.vai_tro ??
          []

      } catch (error) {
        this.supportDataWarning = 'Khong tai duoc danh sach vai tro. Danh sach tai khoan van hien thi; mot so thao tac bieu mau co the bi gioi han.'
        console.error(
          'Lỗi tải vai trò:',
          error
        )

        throw error
      }
    },

    async getDepartments() {
      try {
        const { data } = await api.get('/admin/nganh')
        this.departments = Array.isArray(data) ? data : (data.data ?? [])
      } catch (error) {
        this.supportDataWarning = 'Khong tai duoc danh sach nganh. Danh sach tai khoan van hien thi; chua the quan ly ho so Sinh vien.'
        console.error(error)
      }
    },

    async getFaculties() {
      try { const { data } = await api.get('/admin/khoa', { params: { per_page: 100 } }); this.faculties = data.data ?? [] }
      catch (error) { this.supportDataWarning = 'Không tải được danh sách khoa; hồ sơ Sinh viên chưa thể lưu.' }
    },

    async getClasses() {
      try { const { data } = await api.get('/admin/lop-hoc', { params: { per_page: 100 } }); this.classes = data.data ?? [] }
      catch (error) { this.supportDataWarning = 'Không tải được danh sách lớp; vẫn có thể tạo hồ sơ không phân lớp.' }
    },

    /* =========================
       RESET FILTER
    ========================== */

    resetFilters() {
      /*
        Tạm ngắt watcher search để
        tránh request dư.
      */

      clearTimeout(
        this.searchTimer
      )

      this.search = ''
      this.roleFilter = ''
      this.statusFilter = ''
      this.currentPage = 1

      /*
        Watchers có thể tự gọi lại.
        Request này đảm bảo dữ liệu
        được tải ngay.
      */

      this.getUsers()
    },

    /* =========================
       PAGINATION
    ========================== */

    changePage(page) {
      if (
        page < 1 ||
        page > this.lastPage ||
        page === this.currentPage
      ) {
        return
      }

      this.currentPage = page

      this.getUsers()
    },

    /* =========================
       OPEN CREATE
    ========================== */

    openCreateModal() {
      this.editingUser = null
      this.formError = ''

      this.form = {
        ho_ten: '',
        email: '',
        password: '',
        vai_tro_id: '',
        trang_thai: 'hoat_dong',
        ma_sinh_vien: '',
        khoa_id: '',
        nganh_id: '',
        nam_trung_tuyen: new Date().getFullYear(),
        lop_hoc_ids: [],
      }

      this.showModal = true
    },

    /* =========================
       OPEN EDIT
    ========================== */

    openEditModal(user) {
      this.editingUser = user
      this.formError = ''

      this.form = {
        ho_ten:
          user.ho_ten ?? '',

        email:
          user.email ?? '',

        password: '',

        vai_tro_id:
          user.vai_tro_id ??
          user.vai_tro?.id ??
          '',

        trang_thai:
          user.trang_thai ??
          'hoat_dong',
        ma_sinh_vien: user.sinh_vien?.ma_sinh_vien ?? '',
        khoa_id: user.sinh_vien?.nganh?.khoa_id ?? '',
        nganh_id: user.sinh_vien?.nganh_id ?? '',
        nam_trung_tuyen: user.sinh_vien?.nam_trung_tuyen ?? new Date().getFullYear(),
        lop_hoc_ids: (user.thanh_vien_lops ?? []).filter((membership) => membership.trang_thai === 'dang_hoc').map((membership) => Number(membership.lop_hoc_id)),
      }

      this.showModal = true
    },

    /* =========================
       SAVE USER
    ========================== */

    async saveUser() {
      if (this.saving) {
        return
      }

      this.formError = ''

      /* =========================
         FRONTEND VALIDATION
      ========================== */

      const hoTen =
        this.form.ho_ten.trim()

      const email =
        this.form.email.trim()

      if (!hoTen) {
        this.formError =
          'Vui lòng nhập họ và tên.'

        return
      }

      if (!email) {
        this.formError =
          'Vui lòng nhập email.'

        return
      }

      if (!this.form.vai_tro_id) {
        this.formError =
          'Vui lòng chọn vai trò.'

        return
      }

      if (this.roles.length === 0) {
        this.formError = 'Du lieu vai tro/nganh chua tai duoc. Vui long tai lai trang truoc khi luu.'
        return
      }

      if (this.selectedRoleName === 'sinh_vien' && (!this.form.ma_sinh_vien || !this.form.khoa_id || !this.form.nganh_id || !this.form.nam_trung_tuyen)) {
        this.formError = 'Vui lòng nhập MSSV, khoa, ngành và năm trúng tuyển cho hồ sơ Sinh viên.'
        return
      }

      if (this.selectedRoleName === 'sinh_vien' && this.departments.length === 0) {
        this.formError = 'Danh sach nganh chua tai duoc. Vui long tai lai trang truoc khi luu ho so Sinh vien.'
        return
      }

      if (
        !this.editingUser &&
        this.form.password.length < 8
      ) {
        this.formError =
          'Mật khẩu phải có ít nhất 8 ký tự.'

        return
      }

      if (
        this.editingUser &&
        this.form.password &&
        this.form.password.length < 8
      ) {
        this.formError =
          'Mật khẩu mới phải có ít nhất 8 ký tự.'

        return
      }

      this.saving = true

      try {
        const payload = {
          ho_ten: hoTen,
          email: email,

          vai_tro_id:
            this.form.vai_tro_id,

          trang_thai:
            this.form.trang_thai,
        }

        if (this.selectedRoleName === 'sinh_vien') {
          payload.ma_sinh_vien = this.form.ma_sinh_vien.trim()
          payload.nganh_id = this.form.nganh_id
          payload.khoa_id = this.form.khoa_id
          payload.nam_trung_tuyen = this.form.nam_trung_tuyen
          payload.lop_hoc_ids = this.form.lop_hoc_ids
        }

        /* =========================
           PASSWORD
        ========================== */

        if (
          !this.editingUser ||
          this.form.password
        ) {
          payload.password =
            this.form.password
        }

        /* =========================
           UPDATE
        ========================== */

        if (this.editingUser) {
          await api.post(
            `/admin/nguoi-dung/sua-nguoi-dung/${this.editingUser.id}`,
            payload
          )
        }

        /* =========================
           CREATE
        ========================== */

        else {
          await api.post(
            '/admin/nguoi-dung/them-nguoi-dung',
            payload
          )

          /*
            Backend sắp xếp latest(id)
            nên người mới nằm trang 1.
          */

          this.currentPage = 1
        }

        this.closeModal()

        await this.getUsers()

      } catch (error) {
        this.formError =
          apiError(error)

        console.error(
          'Lỗi lưu người dùng:',
          error
        )
      } finally {
        this.saving = false
      }
    },

    /* =========================
       DELETE USER
    ========================== */

    async deleteUser(user) {
      const confirmed =
        window.confirm(
          `Bạn có chắc muốn xóa tài khoản "${user.ho_ten}" không?`
        )

      if (!confirmed) {
        return
      }

      try {
        await api.post(
          `/admin/nguoi-dung/xoa-nguoi-dung/${user.id}`
        )

        /*
          Nếu xóa người cuối cùng
          trong trang hiện tại thì
          quay về trang trước.
        */

        if (
          this.users.length === 1 &&
          this.currentPage > 1
        ) {
          this.currentPage--
        }

        await this.getUsers()

      } catch (error) {
        window.alert(
          apiError(error)
        )

        console.error(
          'Lỗi xóa người dùng:',
          error
        )
      }
    },

    /* =========================
       CLOSE MODAL
    ========================== */

    closeModal() {
      if (this.saving) {
        return
      }

      this.showModal = false
      this.editingUser = null
      this.formError = ''

      this.form = {
        ho_ten: '',
        email: '',
        password: '',
        vai_tro_id: '',
        trang_thai: 'hoat_dong',
        ma_sinh_vien: '',
        nganh_id: '',
        nam_trung_tuyen: new Date().getFullYear(),
      }
    },

    /* =========================
       STATISTICS
    ========================== */

    countRole(role) {
      return this.users.filter(
        (user) =>
          user.vai_tro
            ?.ten_vai_tro === role
      ).length
    },

    countStatus(status) {
      return this.users.filter(
        (user) =>
          user.trang_thai === status
      ).length
    },

    /* =========================
       FORMAT INITIAL
    ========================== */

    getInitial(name) {
      if (!name) {
        return 'U'
      }

      return name
        .trim()
        .charAt(0)
        .toUpperCase()
    },

    /* =========================
       FORMAT ROLE
    ========================== */

    formatRole(role) {
      const roles = {
        quan_tri_vien:
          'Quản trị viên',

        giang_vien:
          'Giảng viên',

        sinh_vien:
          'Sinh viên',

        tro_giang:
          'Trợ giảng',
      }

      return (
        roles[role] ||
        role ||
        'Chưa có vai trò'
      )
    },

    /* =========================
       FORMAT STATUS
    ========================== */

    formatStatus(status) {
      const statuses = {
        hoat_dong:
          'Hoạt động',

        khong_hoat_dong:
          'Không hoạt động',

        bi_khoa:
          'Bị khóa',
      }

      return (
        statuses[status] ||
        status ||
        '-'
      )
    },

    /* =========================
       ROLE CLASS
    ========================== */

    roleClass(role) {
      const classes = {
        quan_tri_vien:
          'role-admin',

        giang_vien:
          'role-teacher',

        sinh_vien:
          'role-student',

        tro_giang:
          'role-assistant',
      }

      return (
        classes[role] || ''
      )
    },

    /* =========================
       STATUS CLASS
    ========================== */

    statusClass(status) {
      const classes = {
        hoat_dong:
          'status-active',

        khong_hoat_dong:
          'status-inactive',

        bi_khoa:
          'status-locked',
      }

      return (
        classes[status] || ''
      )
    },

    /* =========================
       FORMAT DATE
    ========================== */

    formatDate(date) {
      if (!date) {
        return '-'
      }

      const parsed =
        new Date(date)

      if (
        Number.isNaN(
          parsed.getTime()
        )
      ) {
        return '-'
      }

      return parsed
        .toLocaleDateString(
          'vi-VN'
        )
    },
  },
}
</script>

<style scoped>
/* =========================
   PAGE
========================= */

.user-page {
  width: 100%;
}

/* =========================
   HEADER
========================= */

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;

  gap: 20px;

  margin-bottom: 24px;
}

.page-label {
  margin: 0 0 7px;

  color: #315de5;

  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);

  letter-spacing: 1.4px;
}

.page-header h1 {
  margin: 0;

  color: #1e293b;

  font-size: var(--font-size-3xl);
}

.page-description {
  margin: 7px 0 0;

  color: #8a94a6;

  font-size: var(--font-size-xs);
}

.btn-add {
  display: flex;
  align-items: center;

  border: none;
  border-radius: 9px;

  padding: 11px 17px;

  background: #315de5;

  color: white;

  cursor: pointer;

  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);

  transition: 0.2s;
}

.btn-add:hover {
  background: #274fc9;

  transform: translateY(-1px);
}

.btn-add span {
  margin-right: 6px;

  font-size: var(--font-size-lg);
  line-height: 1;
}

/* =========================
   STATISTICS
========================= */

.stats {
  display: grid;

  grid-template-columns:
    repeat(
      4,
      minmax(0, 1fr)
    );

  gap: 17px;

  margin-bottom: 24px;
}

.stat-card {
  display: flex;
  align-items: center;

  min-width: 0;

  gap: 14px;

  padding: 18px;

  border:
    1px solid #e9edf4;

  border-radius: 12px;

  background: white;

  box-shadow:
    0 4px 13px
    rgba(29, 46, 83, 0.03);
}

.stat-icon {
  display: flex;
  align-items: center;
  justify-content: center;

  width: 44px;
  min-width: 44px;
  height: 44px;

  border-radius: 11px;

  font-weight: var(--font-weight-bold);
}

.stat-card span {
  color: #818a9c;

  font-size: var(--font-size-xs);
}

.stat-card h3 {
  margin: 3px 0;

  color: #1e293b;

  font-size: 22px;
}

.stat-card p {
  margin: 0;

  color: #a0a7b5;

  font-size: var(--font-size-xs);
}

/* =========================
   COLORS
========================= */

.blue {
  background: #edf2ff;
  color: #315de5;
}

.purple {
  background: #f3edff;
  color: #8055d9;
}

.green {
  background: #eaf8f1;
  color: #31966b;
}

.orange {
  background: #fff4e6;
  color: #d78828;
}

/* =========================
   FILTER
========================= */

.support-data-warning {
  margin: 0 0 16px;
  padding: 12px 16px;
  border: 1px solid #f4c77b;
  border-radius: 10px;
  background: #fff8e8;
  color: #754b00;
}

.support-data-warning {
  margin: 0 0 16px;
  padding: 12px 16px;
  border: 1px solid #f4c77b;
  border-radius: 10px;
  background: #fff8e8;
  color: #754b00;
}

.filter-card {
  display: flex;
  align-items: stretch;

  gap: 12px;

  margin-bottom: 18px;

  padding: 17px;

  border:
    1px solid #e9edf4;

  border-radius: 12px;

  background: white;
}

.search-box {
  display: flex;
  align-items: center;

  flex: 1;

  gap: 8px;

  padding: 0 12px;

  border:
    1px solid #e2e8f0;

  border-radius: 8px;

  background: white;
}

.search-box:focus-within {
  border-color: #315de5;

  box-shadow:
    0 0 0 3px
    rgba(49, 93, 229, 0.07);
}

.search-box span {
  color: #94a3b8;

  font-size: var(--font-size-xl);
}

.search-box input {
  width: 100%;

  border: none;

  outline: none;

  padding: 10px 0;

  color: #334155;

  background: transparent;

  font-size: var(--font-size-xs);
}

.filter-card select {
  min-width: 170px;

  border:
    1px solid #e2e8f0;

  border-radius: 8px;

  padding: 0 12px;

  background: white;

  color: #475569;

  outline: none;

  font-size: var(--font-size-xs);
}

.filter-card select:focus {
  border-color: #315de5;
}

.btn-reset {
  border:
    1px solid #e2e8f0;

  border-radius: 8px;

  padding: 0 14px;

  background: #f8fafc;

  color: #64748b;

  cursor: pointer;

  font-size: var(--font-size-xs);
}

.btn-reset:hover {
  border-color: #cbd5e1;

  background: #f1f5f9;
}

/* =========================
   TABLE CARD
========================= */

.table-card {
  overflow: hidden;

  border:
    1px solid #e9edf4;

  border-radius: 12px;

  background: white;

  box-shadow:
    0 4px 13px
    rgba(29, 46, 83, 0.025);
}

.table-wrapper {
  overflow-x: auto;
}

table {
  width: 100%;

  border-collapse: collapse;
}

th {
  padding: 13px 17px;

  background: #f8fafc;

  color: #8490a3;

  text-align: left;

  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);

  letter-spacing: 0.4px;

  white-space: nowrap;
}

td {
  padding: 14px 17px;

  border-top:
    1px solid #edf1f7;

  color: #475569;

  font-size: var(--font-size-xs);

  vertical-align: middle;
}

tbody tr {
  transition:
    background 0.15s;
}

tbody tr:hover {
  background: #fafcff;
}

/* =========================
   USER
========================= */

.user-info {
  display: flex;
  align-items: center;

  gap: 11px;

  min-width: 170px;
}

.avatar {
  display: flex;
  align-items: center;
  justify-content: center;

  width: 38px;
  min-width: 38px;
  height: 38px;

  border-radius: 50%;

  background: #edf2ff;

  color: #315de5;

  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}

.user-name {
  min-width: 0;
}

.user-info strong {
  display: block;

  overflow: hidden;

  max-width: 180px;

  color: #334155;

  font-size: var(--font-size-xs);

  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-info span {
  display: block;

  margin-top: 3px;

  color: #9aa3b5;

  font-size: var(--font-size-xs);
}

.email {
  color: #64748b;

  white-space: nowrap;
}

/* =========================
   BADGES
========================= */

.role-badge,
.status-badge {
  display: inline-flex;
  align-items: center;

  gap: 5px;

  border-radius: 20px;

  padding: 5px 9px;

  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);

  white-space: nowrap;
}

.role-admin {
  background: #f3edff;
  color: #8055d9;
}

.role-teacher {
  background: #edf2ff;
  color: #315de5;
}

.role-student {
  background: #eaf8f1;
  color: #31966b;
}

.role-assistant {
  background: #fff4e6;
  color: #d78828;
}

.status-active {
  background: #eaf8f1;
  color: #31966b;
}

.status-inactive {
  background: #f1f5f9;
  color: #64748b;
}

.status-locked {
  background: #fff0f1;
  color: #d04444;
}

.dot {
  width: 5px;
  height: 5px;

  border-radius: 50%;

  background: currentColor;
}

/* =========================
   ACTIONS
========================= */

.actions {
  display: flex;

  gap: 7px;
}

.actions button {
  display: flex;
  align-items: center;
  justify-content: center;

  width: 30px;
  height: 30px;

  border: none;

  border-radius: 7px;

  cursor: pointer;

  transition: 0.2s;
}

.actions button:hover {
  transform: translateY(-1px);
}

.btn-edit {
  background: #edf2ff;
  color: #315de5;
}

.btn-edit:hover {
  background: #dfe7ff;
}

.btn-delete {
  background: #fff0f1;
  color: #d04444;
}

.btn-delete:hover {
  background: #ffe3e5;
}

/* =========================
   PAGINATION
========================= */

.pagination-container {
  display: flex;
  align-items: center;
  justify-content: space-between;

  gap: 15px;

  padding: 14px 17px;

  border-top:
    1px solid #edf1f7;

  background: #fff;
}

.pagination-info {
  color: #94a3b8;

  font-size: var(--font-size-xs);
}

.pagination-info strong {
  color: #64748b;
}

.pagination {
  display: flex;
  align-items: center;

  gap: 6px;
}

.pagination button {
  min-width: 31px;
  height: 31px;

  border:
    1px solid #e2e8f0;

  border-radius: 7px;

  padding: 0 8px;

  background: white;

  color: #64748b;

  cursor: pointer;

  font-size: var(--font-size-xs);

  transition: 0.15s;
}

.pagination button:hover:not(:disabled) {
  border-color: #315de5;

  color: #315de5;
}

.pagination button.active {
  border-color: #315de5;

  background: #315de5;

  color: white;
}

.pagination button:disabled {
  cursor: not-allowed;

  opacity: 0.4;
}

/* =========================
   STATE
========================= */

.state-message {
  padding: 45px 20px;

  color: #94a3b8;

  text-align: center;

  font-size: var(--font-size-xs);
}

.state-message.error {
  color: #d04444;

  background: #fffafb;
}

.btn-retry {
  display: block;

  margin: 12px auto 0;

  border: none;

  border-radius: 7px;

  padding: 8px 14px;

  background: #315de5;

  color: white;

  cursor: pointer;

  font-size: var(--font-size-xs);
}

/* =========================
   MODAL OVERLAY
========================= */

.modal-overlay {
  position: fixed;

  z-index: 10050;

  isolation: isolate;

  inset: 0;

  display: flex;
  align-items: center;
  justify-content: center;
  overflow-y: auto;
  overscroll-behavior: contain;

  padding: 20px;

  background:
    rgba(15, 23, 42, 0.42);

  backdrop-filter:
    blur(2px);
}

/* =========================
   MODAL
========================= */

.admin-crud-modal {
  position: relative;
  display: block;
  width: 100%;
  max-width: 520px;

  max-height: calc(
    100vh - 40px
  );
  max-height: calc(100dvh - 40px);
  min-height: 0;
  flex: 0 1 auto;

  overflow-y: auto;

  border-radius: 14px;

  padding: 24px;

  background: white;

  box-shadow:
    0 20px 50px
    rgba(15, 23, 42, 0.18);
}

.admin-crud-modal-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;

  gap: 15px;

  margin-bottom: 22px;
}

.admin-crud-modal-header h2 {
  margin: 0;

  color: #1e293b;

  font-size: var(--font-size-xl);
}

.admin-crud-modal-header p {
  margin: 5px 0 0;

  color: #94a3b8;

  font-size: var(--font-size-xs);
}

.close-button {
  border: none;

  padding: 0;

  background: transparent;

  color: #94a3b8;

  cursor: pointer;

  font-size: 25px;
  line-height: 1;
}

.close-button:hover {
  color: #475569;
}

/* =========================
   FORM
========================= */

.form-group {
  margin-bottom: 16px;
}

.form-group label {
  display: block;

  margin-bottom: 7px;

  color: #475569;

  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.form-group label b {
  color: #d04444;
}

.form-group input:not([type="checkbox"]),
.form-group select {
  box-sizing: border-box;

  width: 100%;

  border:
    1px solid #e2e8f0;

  border-radius: 8px;

  padding: 10px 11px;

  background: white;

  color: #334155;

  outline: none;

  font-size: var(--font-size-xs);

  transition: 0.15s;
}

.form-group input:not([type="checkbox"]):focus,
.form-group select:focus {
  border-color: #315de5;

  box-shadow:
    0 0 0 3px
    rgba(49, 93, 229, 0.08);
}

.form-group input::placeholder {
  color: #b0b7c4;
}

.form-group small {
  display: block;

  margin-top: 6px;

  color: #94a3b8;

  font-size: var(--font-size-xs);
}

.class-select-list { max-height: 150px; overflow: auto; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 11px; }
.class-option { display: flex !important; align-items: center; gap: 8px; margin: 0 !important; padding: 6px 0; }
.class-option input { width: auto; }

.form-row {
  display: grid;

  grid-template-columns:
    1fr 1fr;

  gap: 14px;
}

.form-error {
  margin-top: 5px;

  border-radius: 8px;

  padding: 10px 12px;

  background: #fff0f1;

  color: #c43d4b;

  font-size: var(--font-size-xs);
}

/* =========================
   MODAL FOOTER
========================= */

.admin-crud-modal-footer {
  display: flex;
  justify-content: flex-end;

  gap: 9px;

  margin-top: 24px;

  padding-top: 17px;

  border-top:
    1px solid #edf1f7;
}

.btn-cancel,
.btn-save {
  border: none;

  border-radius: 8px;

  padding: 10px 16px;

  cursor: pointer;

  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);

  transition: 0.2s;
}

.btn-cancel {
  background: #f1f5f9;

  color: #64748b;
}

.btn-cancel:hover:not(:disabled) {
  background: #e2e8f0;
}

.btn-save {
  background: #315de5;

  color: white;
}

.btn-save:hover:not(:disabled) {
  background: #274fc9;
}

.btn-save:disabled,
.btn-cancel:disabled {
  cursor: not-allowed;

  opacity: 0.6;
}

/* =========================
   RESPONSIVE
========================= */

@media (max-width: 1200px) {
  .stats {
    grid-template-columns:
      repeat(2, 1fr);
  }
}

@media (max-width: 900px) {
  .filter-card {
    flex-wrap: wrap;
  }

  .search-box {
    flex-basis: 100%;
  }

  .filter-card select {
    flex: 1;

    min-height: 38px;
  }
}

@media (max-width: 750px) {
  .page-header {
    align-items: flex-start;

    flex-direction: column;
  }

  .btn-add {
    width: 100%;

    justify-content: center;
  }

  .stats {
    grid-template-columns: 1fr;
  }

  .filter-card {
    flex-direction: column;
  }

  .filter-card select,
  .btn-reset {
    width: 100%;

    min-height: 38px;
  }

  .form-row {
    grid-template-columns: 1fr;

    gap: 0;
  }

  .pagination-container {
    align-items: flex-start;

    flex-direction: column;
  }

  .pagination {
    flex-wrap: wrap;
  }
}
</style>
