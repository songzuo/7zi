/**
 * T790: NewsletterSubscribeForm 深化（基线 T632 的 3 条已覆盖:
 * label/type/required、空提交错误关联、合法邮箱提示未配置）。
 * 本文件只补未覆盖分支: 非法格式矩阵、trim、错误后修改清错、
 * notice 与后续提交切换、多次点击幂等、属性/初始状态。
 * 源码无 fetch/端点/payload —— 不编造 payload 断言。
 */
import {describe,it,expect} from 'vitest'
import {render,screen} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {NewsletterSubscribeForm} from '@/components/blog/NewsletterSubscribeForm'

const btn=()=>screen.getByRole('button',{name:'订阅'})
const input=()=>screen.getByLabelText(/邮箱/)

describe('T790 NewsletterSubscribeForm validation branches',()=>{
  it('初始属性: name/autocomplete/placeholder/noValidate form',()=>{
    const {container}=render(<NewsletterSubscribeForm/>)
    const el=input() as HTMLInputElement
    expect(el.name).toBe('email'); expect(el.autocomplete).toBe('email')
    expect(el.placeholder).toBe('输入您的邮箱'); expect(el.value).toBe('')
    expect(container.querySelector('form')).toHaveAttribute('novalidate')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(/暂未配置/)).not.toBeInTheDocument()
  })
  it('非法: 无@ 纯文本 -> Invalid email format 并 aria-invalid',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'not-an-email'); await u.click(btn())
    expect(await screen.findByRole('alert')).toHaveTextContent('邮箱格式不正确')
    expect(input()).toHaveAttribute('aria-invalid','true')
    expect(screen.queryByText(/暂未配置/)).not.toBeInTheDocument()
  })
  it('非法: a@b 无域名点 -> 格式错误',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'a@b'); await u.click(btn())
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email format')
  })
  it('非法: @example.com 空本地部分',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'@example.com'); await u.click(btn())
    expect(await screen.findByRole('alert')).toHaveTextContent('邮箱格式不正确')
  })
  it('非法: 含空格 a b@c.com',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'a b@c.com'); await u.click(btn())
    expect(await screen.findByRole('alert')).toHaveTextContent('邮箱格式不正确')
  })
  it('空白仅空格 -> trim 后空错误 (请输入您的邮箱), 非格式错误',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'   '); await u.click(btn())
    const a=await screen.findByRole('alert'); expect(a).toHaveTextContent('请输入您的邮箱')
    expect(a).not.toHaveTextContent('格式不正确')
  })
  it('前后空格合法邮箱 trim 后通过提示未配置',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'  user@example.com  '); await u.click(btn())
    expect(await screen.findByText(/暂未配置/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
  it('带子域名/加号合法: user+tag@mail.example.co.uk 通过',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'user+tag@mail.example.co.uk'); await u.click(btn())
    expect(await screen.findByText(/Subscription service is not configured/)).toBeInTheDocument()
  })
  it('出错后在输入上修改 -> 错误立即清除且 aria-invalid/describedby 消失',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.click(btn()); expect(await screen.findByRole('alert')).toBeInTheDocument()
    await u.type(input(),'x')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(input()).not.toHaveAttribute('aria-invalid')
    expect(input()).not.toHaveAttribute('aria-describedby')
  })
  it('notice 后改为空再提交 -> notice 被清、显示空错误',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'user@example.com'); await u.click(btn())
    expect(await screen.findByText(/暂未配置/)).toBeInTheDocument()
    await u.clear(input()); await u.click(btn())
    expect(await screen.findByRole('alert')).toHaveTextContent('请输入您的邮箱')
    expect(screen.queryByText(/暂未配置/)).not.toBeInTheDocument()
  })
  it('合法重复点击两次 -> notice 仍唯一、按钮不禁用、无错误',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    await u.type(input(),'user@example.com'); await u.click(btn()); await u.click(btn())
    expect(await screen.findByText(/暂未配置/)).toBeInTheDocument()
    expect(screen.getAllByText(/暂未配置/)).toHaveLength(1)
    expect(btn()).not.toBeDisabled(); expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
  it('notice 状态下 aria-describedby 指向 notice id 且无 aria-invalid',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    const el=input(); await u.type(el,'a@b.co'); await u.click(btn())
    const n=await screen.findByText(/暂未配置/)
    expect(el).toHaveAttribute('aria-describedby',n.id||'blog-newsletter-notice')
    expect(el).not.toHaveAttribute('aria-invalid')
    expect(n.id).toBe('blog-newsletter-notice')
  })
  it('错误状态下 aria-describedby 精确为 error id',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    const el=input(); await u.click(btn())
    const a=await screen.findByRole('alert')
    expect(el).toHaveAttribute('aria-describedby','blog-newsletter-error')
    expect(a.id).toBe('blog-newsletter-error')
  })
  it('提交按钮为 type=submit 且文案订阅; 输入值保留 (成功路径不清空邮箱)',async()=>{
    const u=userEvent.setup(); render(<NewsletterSubscribeForm/>)
    expect(btn()).toHaveAttribute('type','submit'); expect(btn()).toHaveTextContent('订阅')
    const el=input(); await u.type(el,'keep@example.com'); await u.click(btn())
    expect(await screen.findByText(/暂未配置/)).toBeInTheDocument()
    expect((input() as HTMLInputElement).value).toBe('keep@example.com')
  })
})
