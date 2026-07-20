import { Suspense } from 'react'
import ResetPasswordForm from './reset-password-form'

export const dynamic = 'force-dynamic'

export default function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>
}) {
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm searchParams={searchParams} />
    </Suspense>
  )
}
