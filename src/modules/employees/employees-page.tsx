import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { PageHeader } from '@/components/shared/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MembersPanel } from './members-panel'
import { RolesPanel } from './roles-panel'

export function EmployeesPage() {
  const { can } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const canRoles = companyId ? can('roles.view', companyId) : can('roles.view')
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Funcionários"
        description={currentCompany ? `Equipe de ${currentCompany.name}, vínculos e permissões.` : 'Equipes de todas as empresas, vínculos e permissões.'}
      />
      <Tabs defaultValue="members">
        <TabsList>
          <TabsTrigger value="members">Funcionários</TabsTrigger>
          {canRoles && <TabsTrigger value="roles">Roles e permissões</TabsTrigger>}
        </TabsList>
        <TabsContent value="members" className="mt-4">
          <MembersPanel companyId={companyId} />
        </TabsContent>
        {canRoles && (
          <TabsContent value="roles" className="mt-4">
            <RolesPanel companyId={companyId} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}
